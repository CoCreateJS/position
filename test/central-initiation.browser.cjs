const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

const root = path.resolve(__dirname, '..');
let directory, browser, server, origin;

before(async () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'position-central-init-'));
    const config = await require('../webpack.config.js')({}, { mode: 'development' });
    config.context = root;
    config.output.path = directory;
    config.devtool = false;
    config.plugins = config.plugins.filter(plugin => plugin.constructor.name !== 'FileUploader');
    const compiler = require('webpack')(config);
    try {
        await new Promise((resolve, reject) => compiler.run((error, stats) => {
            if (error) return reject(error);
            if (stats.hasErrors()) return reject(new Error(stats.toString({ all: false, errors: true })));
            resolve();
        }));
    } finally { await new Promise(resolve => compiler.close(resolve)); }
    const relayCompiler = require('webpack')({
        mode: 'development',
        target: 'web',
        entry: path.resolve(process.env.COCREATE_ELEMENTS_PATH || '/home/ubuntu/Dev/CoCreateJS/modules/elements', 'src/iframeHandler.js'),
        output: { path: directory, filename: 'iframe-relay.js' }
    });
    try {
        await new Promise((resolve, reject) => relayCompiler.run((error, stats) => {
            if (error) return reject(error);
            if (stats.hasErrors()) return reject(new Error(stats.toString({ all: false, errors: true })));
            resolve();
        }));
    } finally { await new Promise(resolve => relayCompiler.close(resolve)); }
    server = http.createServer((request, response) => {
        const pathname = new URL(request.url, 'http://localhost').pathname;
        if (pathname === '/') {
            response.setHeader('Content-Type', 'text/html');
            return response.end('<!doctype html><body></body>');
        }
        const file = path.resolve(directory, '.' + pathname);
        if (!file.startsWith(directory + '/') || !fs.existsSync(file)) return response.writeHead(404).end();
        response.setHeader('Content-Type', file.endsWith('.css') ? 'text/css' : 'application/javascript');
        response.end(fs.readFileSync(file));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
        ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
});

after(async () => {
    await browser?.close();
    if (server) {
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
    }
    if (directory) fs.rmSync(directory, { recursive: true, force: true });
});

async function pageWithPosition() {
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
    page.setDefaultTimeout(5000);
    await page.goto(origin);
    await page.addStyleTag({ url: origin + '/CoCreate-position.css' });
    await page.addScriptTag({ url: origin + '/CoCreate-position.js' });
    return page;
}

async function pageWithPositionAndRelay() {
    const page = await pageWithPosition();
    await page.addScriptTag({ url: origin + '/iframe-relay.js' });
    return page;
}

test('first top-document interaction survives lazy loading and initiates once without Elements', async () => {
    const page = await pageWithPosition();
    try {
        await page.evaluate(() => {
            const source = document.createElement('div');
            source.id = 'first';
            source.setAttribute('draggable', '');
            source.style.cssText = 'position:absolute;left:20px;top:20px;width:100px;height:40px';
            source.movestarts = 0;
            source.addEventListener('element-movestart', () => source.movestarts++);
            document.body.append(source);
            source.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: 30, clientY: 30 }));
        });
        await page.waitForTimeout(260);
        await page.evaluate(() => document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, buttons: 1, clientX: 100, clientY: 100 })));
        await page.waitForFunction(() => document.querySelector('#first').movestarts === 1);
        await page.evaluate(() => document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, clientX: 100, clientY: 100 })));
        assert.deepEqual(await page.evaluate(() => ({ starts: document.querySelector('#first').movestarts, controller: !!document.querySelector('#first').position?._positionController })),
            { starts: 1, controller: true });
    } finally { await page.close(); }
});

test('release before lazy loading completes cancels the pending first interaction', async () => {
    const page = await pageWithPosition();
    try {
        await page.evaluate(() => {
            const source = document.createElement('div');
            source.id = 'released-first';
            source.setAttribute('draggable', '');
            source.style.cssText = 'position:absolute;left:20px;top:20px;width:100px;height:40px';
            source.movestarts = 0;
            source.addEventListener('element-movestart', () => source.movestarts++);
            document.body.append(source);
            source.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: 30, clientY: 30 }));
            document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, clientX: 30, clientY: 30 }));
        });
        await page.waitForTimeout(260);
        assert.equal(await page.evaluate(() => document.querySelector('#released-first').movestarts), 0);
        await page.evaluate(() => document.querySelector('#released-first').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: 30, clientY: 30 })));
        await page.waitForTimeout(240);
        await page.evaluate(() => document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, buttons: 1, clientX: 100, clientY: 100 })));
        await page.waitForFunction(() => document.querySelector('#released-first').movestarts === 1);
        await page.evaluate(() => document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, clientX: 100, clientY: 100 })));
        assert.equal(await page.evaluate(() => document.querySelector('#released-first').movestarts), 1);
    } finally { await page.close(); }
});

test('delegated cloning initializes on demand and receives one top-level start', async () => {
    const page = await pageWithPosition();
    try {
        await page.evaluate(() => {
            const scope = document.createElement('section');
            scope.id = 'scope';
            scope.setAttribute('clonable-query', '.copy[]');
            scope.setAttribute('droppable-query', '.drop[]');
            scope.innerHTML = '<div id="copy" class="copy" style="width:100px;height:40px">copy</div><div class="drop" style="margin-top:80px;width:200px;height:160px"></div>';
            scope.querySelector('#copy').starts = 0;
            scope.querySelector('#copy').addEventListener('element-movestart', () => scope.querySelector('#copy').starts++);
            document.body.append(scope);
        });
        await page.waitForTimeout(30);
        await page.evaluate(() => document.querySelector('#copy').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: 30, clientY: 30 })));
        await page.waitForTimeout(240);
        await page.evaluate(() => {
            document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, buttons: 1, clientX: 130, clientY: 120 }));
            document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, clientX: 130, clientY: 120 }));
        });
        await page.waitForFunction(() => document.querySelector('#copy').starts === 1);
        assert.deepEqual(await page.evaluate(() => ({ starts: document.querySelector('#copy').starts, type: document.querySelector('#copy').position.dragType,
            controller: !!document.querySelector('#copy').position._positionController })),
            { starts: 1, type: 'clonable', controller: true });
    } finally { await page.close(); }
});

test('touch initiation uses the same single top-document path', async () => {
    const page = await pageWithPosition();
    try {
        await page.evaluate(() => {
            const source = document.createElement('div');
            source.id = 'touch-source';
            source.setAttribute('draggable', '');
            source.style.cssText = 'position:absolute;left:20px;top:20px;width:100px;height:40px';
            source.movestarts = 0;
            source.addEventListener('element-movestart', () => source.movestarts++);
            document.body.append(source);
            const touch = (target, x, y) => ({ target, clientX: x, clientY: y, identifier: 1 });
            const start = new Event('touchstart', { bubbles: true, cancelable: true });
            Object.defineProperties(start, { touches: { value: [touch(source, 30, 30)] }, changedTouches: { value: [touch(source, 30, 30)] } });
            source.dispatchEvent(start);
        });
        await page.waitForTimeout(260);
        await page.evaluate(() => {
            const source = document.querySelector('#touch-source');
            const move = new Event('touchmove', { bubbles: true, cancelable: true });
            Object.defineProperties(move, { touches: { value: [{ target: source, clientX: 110, clientY: 110, identifier: 1 }] }, changedTouches: { value: [] } });
            document.dispatchEvent(move);
            const end = new Event('touchend', { bubbles: true, cancelable: true });
            Object.defineProperties(end, { touches: { value: [] }, changedTouches: { value: [{ target: source, clientX: 110, clientY: 110, identifier: 1 }] } });
            document.dispatchEvent(end);
        });
        await page.waitForFunction(() => document.querySelector('#touch-source').movestarts === 1);
        assert.equal(await page.evaluate(() => document.querySelector('#touch-source').movestarts), 1);
    } finally { await page.close(); }
});

test('drag handles gate initiation and continue to exclude interactive controls', async () => {
    const page = await pageWithPosition();
    try {
        await page.evaluate(() => {
            document.body.innerHTML = '<div id="handle-source" draggable style="position:absolute;left:20px;top:20px;width:180px;height:80px"><div id="handle" drag-handle><button id="control">control</button><span id="handle-text">handle</span></div><span id="outside">outside</span></div>';
            const source = document.querySelector('#handle-source');
            source.movestarts = 0;
            source.addEventListener('element-movestart', () => source.movestarts++);
            document.querySelector('#outside').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: 40, clientY: 60 }));
        });
        await page.waitForTimeout(240);
        await page.evaluate(() => document.querySelector('#control').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: 30, clientY: 30 })));
        await page.waitForTimeout(240);
        assert.equal(await page.evaluate(() => document.querySelector('#handle-source').movestarts), 0);
        await page.evaluate(() => document.querySelector('#handle-text').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: 90, clientY: 30 })));
        await page.waitForTimeout(240);
        await page.evaluate(() => document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, buttons: 1, clientX: 160, clientY: 130 })));
        await page.waitForFunction(() => document.querySelector('#handle-source').movestarts === 1);
        await page.evaluate(() => document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, clientX: 160, clientY: 130 })));
        assert.equal(await page.evaluate(() => document.querySelector('#handle-source').movestarts), 1);
    } finally { await page.close(); }
});

test('a relayed event from a child document initiates through the top-level runtime', async () => {
    const page = await pageWithPosition();
    try {
        await page.evaluate(() => {
            const frame = document.createElement('iframe');
            frame.id = 'frame';
            frame.style.cssText = 'position:absolute;left:100px;top:100px;width:300px;height:200px;border:8px solid;transform:scale(1.5);transform-origin:top left';
            frame.srcdoc = '<!doctype html><body><div id="inside" draggable style="position:absolute;left:10px;top:10px;width:100px;height:40px"></div><script>window.pointerRegistrations=0;const add=Document.prototype.addEventListener;Document.prototype.addEventListener=function(type,...args){if(["mousedown","mousemove","mouseup","touchstart","touchmove","touchend","touchcancel"].includes(type))window.pointerRegistrations++;return add.call(this,type,...args)}</script></body>';
            document.body.append(frame);
        });
        await page.waitForFunction(() => document.querySelector('#frame').contentDocument?.querySelector('#inside'));
        await page.evaluate(() => {
            const frame = document.querySelector('#frame');
            const doc = frame.contentDocument;
            const target = doc.querySelector('#inside');
            target.movestarts = 0;
            target.addEventListener('element-movestart', () => target.movestarts++);
            const originalEvent = new frame.contentWindow.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: 20, clientY: 20 });
            frame.dispatchEvent(new CustomEvent('mousedown', { bubbles: true, cancelable: true,
                detail: { target, document: doc, cursor: { x: 20, y: 20 }, originalEvent } }));
        });
        await page.waitForTimeout(260);
        await page.evaluate(() => {
            const frame = document.querySelector('#frame');
            const doc = frame.contentDocument;
            const target = doc.querySelector('#inside');
            const originalEvent = new frame.contentWindow.MouseEvent('mousemove', { bubbles: true, cancelable: true, buttons: 1, clientX: 90, clientY: 90 });
            frame.dispatchEvent(new CustomEvent('mousemove', { bubbles: true, cancelable: true,
                detail: { target, document: doc, cursor: { x: 90, y: 90 }, originalEvent } }));
        });
        await page.waitForSelector('.position-moving-preview');
        const preview = await page.locator('.position-moving-preview').boundingBox();
        const expected = await page.evaluate(() => {
            const frame = document.querySelector('#frame');
            const rect = frame.getBoundingClientRect();
            const scale = rect.width / frame.offsetWidth;
            return { left: rect.left + (frame.clientLeft + 90) * scale - 15,
                top: rect.top + (frame.clientTop + 90) * scale - 15 };
        });
        assert.ok(Math.abs(preview.x - expected.left) < 2, `preview x ${preview.x} should match ${expected.left}`);
        assert.ok(Math.abs(preview.y - expected.top) < 2, `preview y ${preview.y} should match ${expected.top}`);
        await page.evaluate(() => {
            const frame = document.querySelector('#frame');
            const doc = frame.contentDocument;
            const target = doc.querySelector('#inside');
            frame.dispatchEvent(new CustomEvent('mouseup', { bubbles: true, cancelable: true,
                detail: { target, document: doc, cursor: { x: 90, y: 90 }, originalEvent: new frame.contentWindow.MouseEvent('mouseup', { bubbles: true, clientX: 90, clientY: 90 }) } }));
        });
        await page.waitForFunction(() => document.querySelector('#frame').contentDocument.querySelector('#inside').movestarts === 1);
        assert.deepEqual(await page.evaluate(() => ({ controller: !!document.querySelector('#frame').contentDocument.querySelector('#inside').position?._positionController,
            childListeners: document.querySelector('#frame').contentWindow.pointerRegistrations })), { controller: true, childListeners: 0 });
    } finally { await page.close(); }
});

test('nested Position runtime does not install start listeners or initialize controllers', async () => {
    const page = await pageWithPosition();
    try {
        await page.evaluate(() => {
            const frame = document.createElement('iframe');
            frame.id = 'nested';
            frame.srcdoc = '<!doctype html><body><div id="nested-drag" draggable></div><script>window.positionStartListeners=0;const add=Document.prototype.addEventListener;Document.prototype.addEventListener=function(type,...args){if(type==="mousedown"||type==="touchstart")window.positionStartListeners++;return add.call(this,type,...args)}</script><script src="/CoCreate-position.js"></script></body>';
            document.body.append(frame);
        });
        await page.waitForFunction(() => document.querySelector('#nested').contentDocument?.querySelector('#nested-drag'));
        await page.waitForTimeout(100);
        assert.deepEqual(await page.evaluate(() => ({ starts: document.querySelector('#nested').contentWindow.positionStartListeners,
            controller: !!document.querySelector('#nested').contentDocument.querySelector('#nested-drag').position?._positionController })),
            { starts: 0, controller: false });
    } finally { await page.close(); }
});

test('a dynamically inserted iframe uses one active overlay for drop and removes it after success', async () => {
    const page = await pageWithPosition();
    try {
        await page.evaluate(() => {
            document.body.style.height = '1600px';
            const scope = document.createElement('section');
            scope.id = 'overlay-scope';
            scope.setAttribute('draggable-query', '.source[]');
            scope.setAttribute('droppable-query', '#dynamic-frame $contentDocument #inner-frame $contentDocument .drop[]');
            scope.innerHTML = '<div id="overlay-source" class="source" style="position:absolute;left:20px;top:20px;width:80px;height:40px">source</div>';
            document.body.append(scope);
            const frame = document.createElement('iframe');
            frame.id = 'dynamic-frame';
            frame.style.cssText = 'position:absolute;left:220px;top:30px;width:260px;height:200px;border:7px solid';
            frame.srcdoc = '<!doctype html><body style="margin:0"><iframe id="inner-frame" style="width:220px;height:160px;border:4px solid" srcdoc="<!doctype html><body><div class=&quot;drop&quot; style=&quot;width:200px;height:140px&quot;></div></body>"></iframe></body>';
            scope.append(frame);
        });
        await page.waitForFunction(() => document.querySelector('#dynamic-frame').contentDocument?.querySelector('#inner-frame')?.contentDocument?.querySelector('.drop'));
        assert.equal(await page.locator('.position-iframe-overlay').count(), 0);
        await page.locator('#overlay-source').hover();
        await page.mouse.down();
        await page.waitForFunction(() => document.querySelector('#overlay-source').position?.clickedInfo?.isMoving);
        await page.waitForFunction(() => document.querySelectorAll('.position-iframe-overlay').length === 1);
        const frameBox = await page.locator('#dynamic-frame').boundingBox();
        const overlayBox = await page.locator('.position-iframe-overlay').boundingBox();
        assert.ok(Math.abs(frameBox.x - overlayBox.x) < 1 && Math.abs(frameBox.y - overlayBox.y) < 1);
        await page.evaluate(() => {
            window.scrollTo(0, 40);
            document.querySelector('#dynamic-frame').style.left = '250px';
            window.dispatchEvent(new Event('resize'));
        });
        await page.waitForFunction(() => {
            const frame = document.querySelector('#dynamic-frame');
            const overlay = document.querySelector('.position-iframe-overlay');
            return Math.abs(frame.getBoundingClientRect().left - overlay.getBoundingClientRect().left) < 1 &&
                Math.abs(frame.getBoundingClientRect().top - overlay.getBoundingClientRect().top) < 1;
        });
        const dropBox = await page.frameLocator('#dynamic-frame').frameLocator('#inner-frame').locator('.drop').boundingBox();
        await page.mouse.move(dropBox.x + 80, dropBox.y + 80, { steps: 5 });
        await page.waitForFunction(() => document.querySelector('#overlay-source').position.reference?.document ===
            document.querySelector('#dynamic-frame').contentDocument.querySelector('#inner-frame').contentDocument);
        await page.mouse.up();
        await page.waitForFunction(() => document.querySelector('#dynamic-frame').contentDocument.querySelector('#inner-frame').contentDocument.querySelector('#overlay-source'));
        assert.equal(await page.locator('.position-iframe-overlay').count(), 0);
    } finally { await page.close(); }
});

test('iframe overlays are removed when an active drag is cancelled', async () => {
    const page = await pageWithPosition();
    try {
        await page.evaluate(() => {
            const scope = document.createElement('section');
            scope.setAttribute('draggable-query', '.source[]');
            scope.setAttribute('droppable-query', '#frame $contentDocument .drop[]');
            scope.innerHTML = '<div id="cancel-source" class="source" style="position:absolute;left:20px;top:20px;width:80px;height:40px">source</div>';
            const frame = document.createElement('iframe');
            frame.id = 'frame';
            frame.srcdoc = '<!doctype html><body><div class="drop" style="width:200px;height:160px"></div></body>';
            scope.append(frame);
            document.body.append(scope);
        });
        await page.waitForFunction(() => document.querySelector('#frame').contentDocument?.querySelector('.drop'));
        await page.locator('#cancel-source').hover();
        await page.mouse.down();
        await page.waitForFunction(() => document.querySelectorAll('.position-iframe-overlay').length === 1);
        await page.evaluate(() => window.dispatchEvent(new Event('blur')));
        await page.waitForFunction(() => document.querySelectorAll('.position-iframe-overlay').length === 0);
        assert.equal(await page.locator('.position-moving-preview').count(), 0);
    } finally { await page.close(); }
});

test('touch drag uses the overlay hit test to drop into an iframe', async () => {
    const page = await pageWithPosition();
    try {
        await page.evaluate(() => {
            const scope = document.createElement('section');
            scope.setAttribute('draggable-query', '.source[]');
            scope.setAttribute('droppable-query', '#touch-frame $contentDocument .drop[]');
            scope.innerHTML = '<div id="touch-drop-source" class="source" style="position:absolute;left:20px;top:20px;width:80px;height:40px">source</div>';
            const frame = document.createElement('iframe');
            frame.id = 'touch-frame';
            frame.style.cssText = 'position:absolute;left:220px;top:40px;width:240px;height:180px;border:5px solid';
            frame.srcdoc = '<!doctype html><body><div class="drop" style="width:200px;height:140px"></div></body>';
            scope.append(frame);
            document.body.append(scope);
        });
        await page.waitForFunction(() => document.querySelector('#touch-frame').contentDocument?.querySelector('.drop'));
        await page.evaluate(() => {
            const source = document.querySelector('#touch-drop-source');
            const touch = (target, x, y) => ({ target, clientX: x, clientY: y, identifier: 7 });
            const dispatchTouch = (target, type, touches, changedTouches) => {
                const event = new Event(type, { bubbles: true, cancelable: true });
                Object.defineProperties(event, { touches: { value: touches }, changedTouches: { value: changedTouches } });
                target.dispatchEvent(event);
            };
            dispatchTouch(source, 'touchstart', [touch(source, 30, 30)], [touch(source, 30, 30)]);
            window.dispatchTouch = dispatchTouch;
        });
        await page.waitForFunction(() => document.querySelector('#touch-drop-source').position?.clickedInfo?.isMoving);
        const dropBox = await page.frameLocator('#touch-frame').locator('.drop').boundingBox();
        await page.evaluate(({ x, y }) => {
            const source = document.querySelector('#touch-drop-source');
            const touch = { target: source, clientX: x, clientY: y, identifier: 7 };
            window.dispatchTouch(document, 'touchmove', [touch], []);
        }, { x: dropBox.x + 80, y: dropBox.y + 60 });
        await page.waitForFunction(() => document.querySelector('#touch-drop-source').position.reference?.document ===
            document.querySelector('#touch-frame').contentDocument);
        await page.evaluate(({ x, y }) => {
            const source = document.querySelector('#touch-drop-source');
            const touch = { target: source, clientX: x, clientY: y, identifier: 7 };
            window.dispatchTouch(document, 'touchend', [], [touch]);
        }, { x: dropBox.x + 80, y: dropBox.y + 60 });
        await page.waitForFunction(() => document.querySelector('#touch-frame').contentDocument.querySelector('#touch-drop-source'));
    } finally { await page.close(); }
});

test('nested iframe source drops into the top document through Elements relays at each boundary', async () => {
    const page = await pageWithPositionAndRelay();
    try {
        await page.evaluate(() => {
            const target = document.createElement('div');
            target.id = 'parent-drop';
            target.style.cssText = 'position:absolute;left:500px;top:120px;width:180px;height:140px';
            document.body.append(target);
            const outer = document.createElement('iframe');
            outer.id = 'outer-frame';
            outer.style.cssText = 'position:absolute;left:30px;top:40px;width:380px;height:280px;border:5px solid';
            outer.srcdoc = '<!doctype html><body style="margin:0"><iframe id="inner-frame" style="position:absolute;left:20px;top:20px;width:280px;height:200px;border:4px solid" srcdoc="<!doctype html><body><section id=&quot;scope&quot; draggable-query=&quot;.source[]&quot; droppable-query=&quot;$top #parent-drop[]&quot;><div class=&quot;source&quot; id=&quot;nested-source&quot; style=&quot;position:absolute;left:20px;top:20px;width:80px;height:40px&quot;>source</div></section></body>"></iframe><script src="/iframe-relay.js"></script></body>';
            document.body.append(outer);
        });
        await page.waitForFunction(() => document.querySelector('#outer-frame').contentDocument?.querySelector('#inner-frame')?.contentDocument?.querySelector('#nested-source'));
        await page.frameLocator('#outer-frame').frameLocator('#inner-frame').locator('#nested-source').hover();
        await page.mouse.down();
        await page.waitForFunction(() => document.querySelector('#outer-frame').contentDocument.querySelector('#inner-frame').contentDocument.querySelector('#nested-source').position?.clickedInfo?.isMoving);
        await page.evaluate(() => { window.nestedSource = document.querySelector('#outer-frame').contentDocument.querySelector('#inner-frame').contentDocument.querySelector('#nested-source'); });
        const targetBox = await page.locator('#parent-drop').boundingBox();
        await page.mouse.move(targetBox.x + 70, targetBox.y + 70, { steps: 6 });
        await page.waitForFunction(() => window.nestedSource.position.reference?.document === document &&
            window.nestedSource.position.reference.element.id === 'parent-drop');
        await page.mouse.up();
        await page.waitForFunction(() => document.querySelector('#parent-drop').contains(window.nestedSource));
        assert.equal(await page.locator('.position-iframe-overlay').count(), 0);
    } finally { await page.close(); }
});

test('a relayed source drops into a sibling iframe through the top-document overlay', async () => {
    const page = await pageWithPositionAndRelay();
    try {
        await page.evaluate(() => {
            const sourceFrame = document.createElement('iframe');
            sourceFrame.id = 'source-frame';
            sourceFrame.style.cssText = 'position:absolute;left:20px;top:30px;width:300px;height:220px;border:5px solid';
            sourceFrame.srcdoc = '<!doctype html><body><section draggable-query=".source[]" droppable-query="$top #target-frame $contentDocument .drop[]"><div id="sibling-source" class="source" style="position:absolute;left:20px;top:20px;width:80px;height:40px">source</div></section><script src="/iframe-relay.js"></script></body>';
            const targetFrame = document.createElement('iframe');
            targetFrame.id = 'target-frame';
            targetFrame.style.cssText = 'position:absolute;left:420px;top:60px;width:280px;height:220px;border:6px solid';
            targetFrame.srcdoc = '<!doctype html><body><div class="drop" style="width:240px;height:180px"></div></body>';
            document.body.append(sourceFrame, targetFrame);
        });
        await page.waitForFunction(() => document.querySelector('#source-frame').contentDocument?.querySelector('#sibling-source') &&
            document.querySelector('#target-frame').contentDocument?.querySelector('.drop'));
        const source = page.frameLocator('#source-frame').locator('#sibling-source');
        await source.hover();
        await page.mouse.down();
        await page.waitForFunction(() => document.querySelector('#source-frame').contentDocument.querySelector('#sibling-source').position?.clickedInfo?.isMoving);
        const dropBox = await page.frameLocator('#target-frame').locator('.drop').boundingBox();
        await page.mouse.move(dropBox.x + 80, dropBox.y + 80, { steps: 5 });
        await page.waitForFunction(() => document.querySelector('#source-frame').contentDocument.querySelector('#sibling-source').position.reference?.document ===
            document.querySelector('#target-frame').contentDocument);
        await page.evaluate(() => { window.siblingSource = document.querySelector('#source-frame').contentDocument.querySelector('#sibling-source'); });
        await page.mouse.up();
        await page.waitForFunction(() => document.querySelector('#target-frame').contentDocument.querySelector('.drop').contains(window.siblingSource));
        assert.equal(await page.locator('.position-iframe-overlay').count(), 0);
    } finally { await page.close(); }
});
