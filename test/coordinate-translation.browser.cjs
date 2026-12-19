const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const webpack = require('webpack');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

let directory, browser;

before(async () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'position-coordinates-'));
    const compiler = webpack({
        mode: 'development', target: 'web', devtool: false,
        entry: path.resolve(__dirname, '../src/helpers/coordinates.js'),
        output: { path: directory, filename: 'coordinates.js', library: { name: 'PositionCoordinates', type: 'var' } }
    });
    try {
        await new Promise((resolve, reject) => compiler.run((error, stats) => {
            if (error) return reject(error);
            if (stats.hasErrors()) return reject(new Error(stats.toString({ all: false, errors: true })));
            resolve();
        }));
    } finally { await new Promise(resolve => compiler.close(resolve)); }
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
        ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
});

after(async () => {
    await browser?.close();
    if (directory) fs.rmSync(directory, { recursive: true, force: true });
});

test('point and rectangle translation round-trip through scaled, bordered, nested frames and sibling documents', async () => {
    const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
    try {
        await page.setContent('<!doctype html><body style="height:1800px;margin:0"><iframe id="outer" style="position:absolute;left:100px;top:180px;width:400px;height:300px;border:8px solid;transform:scale(1.5);transform-origin:top left"></iframe></body>');
        await page.evaluate(() => {
            const outer = document.querySelector('#outer');
            outer.srcdoc = '<!doctype html><body style="height:1200px;margin:0"><iframe id="inner" style="position:absolute;left:40px;top:50px;width:200px;height:160px;border:4px solid;transform:scale(.75);transform-origin:top left"></iframe><div id="sibling" style="position:absolute;left:250px;top:30px;width:80px;height:40px"></div></body>';
        });
        await page.waitForFunction(() => document.querySelector('#outer').contentDocument?.querySelector('#inner')?.contentDocument);
        await page.addScriptTag({ path: path.join(directory, 'coordinates.js') });
        const result = await page.evaluate(() => {
            const outer = document.querySelector('#outer');
            const outerDoc = outer.contentDocument;
            const inner = outerDoc.querySelector('#inner');
            const innerDoc = inner.contentDocument;
            document.scrollingElement.scrollTop = 80;
            outerDoc.scrollingElement.scrollTop = 30;
            innerDoc.scrollingElement.scrollTop = 45;
            const sibling = outerDoc.querySelector('#sibling');
            innerDoc.body.insertAdjacentHTML('beforeend', '<div id="target" style="position:absolute;left:10px;top:120px;width:60px;height:35px"></div>');
            const source = { x: 37.25, y: 61.5, document: innerDoc };
            const top = PositionCoordinates.pointToDocument(source, document);
            const returned = PositionCoordinates.pointToDocument(top, innerDoc);
            const siblingPoint = PositionCoordinates.pointToDocument(source, outerDoc);
            const siblingReturned = PositionCoordinates.pointToDocument(siblingPoint, innerDoc);
            const rect = PositionCoordinates.rectToDocument(innerDoc.querySelector('#target').getBoundingClientRect(), innerDoc, document);
            const siblingRect = PositionCoordinates.rectToDocument(sibling.getBoundingClientRect(), outerDoc, innerDoc);
            const siblingRectReturned = PositionCoordinates.rectToDocument(siblingRect, innerDoc, outerDoc);
            const topRect = PositionCoordinates.rectToDocument(innerDoc.querySelector('#target').getBoundingClientRect(), innerDoc, document);
            const overlay = document.createElement('div');
            overlay.style.cssText = `position:fixed;left:${outer.getBoundingClientRect().left}px;top:${outer.getBoundingClientRect().top}px;width:${outer.getBoundingClientRect().width}px;height:${outer.getBoundingClientRect().height}px;z-index:2147483647`;
            overlay.__positionFrame = outer;
            document.body.append(overlay);
            const hits = PositionCoordinates.hitTest({ x: topRect.left + topRect.width / 2,
                y: topRect.top + topRect.height / 2, document });
            return { sourceX: source.x, sourceY: source.y, topX: top?.x, topY: top?.y,
                returnedX: returned?.x, returnedY: returned?.y,
                topDoc: top?.document === document, roundTripDoc: returned?.document === innerDoc,
                siblingDoc: siblingPoint?.document === outerDoc, siblingX: siblingPoint?.x, siblingY: siblingPoint?.y,
                siblingReturnedX: siblingReturned?.x, siblingReturnedY: siblingReturned?.y,
                rect: { left: rect?.left, top: rect?.top, width: rect?.width, height: rect?.height, inTop: rect?.document === document },
                siblingRect: { left: siblingRect?.left, top: siblingRect?.top, width: siblingRect?.width, height: siblingRect?.height, inInner: siblingRect?.document === innerDoc },
                siblingExpected: { left: sibling.getBoundingClientRect().left, top: sibling.getBoundingClientRect().top,
                    width: sibling.getBoundingClientRect().width, height: sibling.getBoundingClientRect().height },
                siblingRectReturned: { left: siblingRectReturned?.left, top: siblingRectReturned?.top,
                    width: siblingRectReturned?.width, height: siblingRectReturned?.height },
                hitElements: hits.map(hit => ({ id: hit.element.id, localName: hit.element.localName,
                    document: hit.document === innerDoc ? 'inner' : hit.document === outerDoc ? 'outer' : 'top' })) };
        });
        assert.ok(result.topDoc && result.roundTripDoc);
        assert.ok(Math.abs(result.returnedX - result.sourceX) < 0.02);
        assert.ok(Math.abs(result.returnedY - result.sourceY) < 0.02);
        assert.ok(result.topX > result.sourceX && result.topY > result.sourceY);
        assert.ok(result.siblingDoc);
        assert.ok(Math.abs(result.siblingReturnedX - result.sourceX) < 0.02);
        assert.ok(Math.abs(result.siblingReturnedY - result.sourceY) < 0.02);
        assert.ok(result.rect.width > 0 && result.rect.height > 0 && result.rect.inTop);
        assert.ok(result.siblingRect.width > 0 && result.siblingRect.height > 0 && result.siblingRect.inInner);
        for (const dimension of ['left', 'top', 'width', 'height'])
            assert.ok(Math.abs(result.siblingRectReturned[dimension] - result.siblingExpected[dimension]) < 0.02);
        assert.deepEqual(result.hitElements, [
            { id: 'target', localName: 'div', document: 'inner' },
            { id: 'inner', localName: 'iframe', document: 'outer' },
            { id: 'outer', localName: 'iframe', document: 'top' }
        ]);
    } finally { await page.close(); }
});
