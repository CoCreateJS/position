function frameFor(document) {
	try { return document?.defaultView?.frameElement || null; }
	catch { return null; }
}

export function topDocument(document) {
	let frame;
	while ((frame = frameFor(document))) document = frame.ownerDocument;
	return document;
}

export function documentPath(sourceDocument, targetDocument) {
	if (!sourceDocument || !targetDocument) return null;
	const sourcePath = [];
	for (let document = sourceDocument; document;) {
		sourcePath.push(document);
		if (document === targetDocument) return sourcePath;
		const frame = frameFor(document);
		document = frame?.ownerDocument || null;
	}
	const targetPath = [];
	for (let document = targetDocument; document;) {
		targetPath.push(document);
		if (sourcePath.includes(document)) {
			const common = targetPath.pop();
			return [...sourcePath.slice(0, sourcePath.indexOf(common) + 1), ...targetPath.reverse()];
		}
		const frame = frameFor(document);
		document = frame?.ownerDocument || null;
	}
	return null;
}

function throughFrame(point, frame, toChild, rect = frame.getBoundingClientRect()) {
	const scaleX = frame.offsetWidth ? rect.width / frame.offsetWidth : 1;
	const scaleY = frame.offsetHeight ? rect.height / frame.offsetHeight : 1;
	return toChild ? {
		x: (point.x - rect.left) / scaleX - frame.clientLeft,
		y: (point.y - rect.top) / scaleY - frame.clientTop
	} : {
		x: rect.left + (frame.clientLeft + point.x) * scaleX,
		y: rect.top + (frame.clientTop + point.y) * scaleY
	};
}

function translate(point, path, opposite) {
	let document = point.document;
	for (let index = 1; index < path.length; index++) {
		const next = path[index];
		let frame = frameFor(document);
		const toChild = next !== frame?.ownerDocument;
		if (toChild) {
			frame = frameFor(next);
			if (frame?.ownerDocument !== document) return null;
		}
		const rect = frame.getBoundingClientRect();
		point = { ...throughFrame(point, frame, toChild, rect), document: next };
		if (opposite) Object.assign(opposite, throughFrame(opposite, frame, toChild, rect));
		document = next;
	}
	return point;
}

export function pointToDocument(point, targetDocument) {
	if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
	if (point.document && point.document === targetDocument) return { ...point };
	const path = documentPath(point.document, targetDocument);
	return path && translate({ ...point }, path);
}

export function hitTest(point, excludedElement) {
	const hits = [];
	let current = point;
	while (current?.document) {
		const elements = current.document.elementsFromPoint(current.x, current.y);
		const target = elements.find(element => element !== excludedElement && !excludedElement?.contains(element) &&
			!element.closest(".position-drag-overlay, .position-moving-preview, [position-marker]"));
		const frame = target?.localName === "iframe" ? target : null;
		if (frame) {
			hits.push({ ...current, element: frame });
			try {
				const document = frame.contentDocument;
				const childPoint = document?.documentElement && { ...throughFrame(current, frame, true), document };
				if (childPoint) {
					current = childPoint;
					continue;
				}
			} catch { /* A cross-origin frame remains a hit-test boundary. */ }
		} else if (target) hits.push({ ...current, element: target });
		break;
	}
	return hits.reverse();
}

export function rectToDocument(rect, sourceDocument, targetDocument) {
	if (!rect) return null;
	const path = documentPath(sourceDocument, targetDocument);
	if (!path) return null;
	const bottomRight = { x: rect.right ?? rect.left + rect.width,
		y: rect.bottom ?? rect.top + rect.height };
	const topLeft = translate({ x: rect.left, y: rect.top, document: sourceDocument }, path, bottomRight);
	if (!topLeft) return null;
	return {
		left: topLeft.x, top: topLeft.y, right: bottomRight.x, bottom: bottomRight.y,
		x: topLeft.x, y: topLeft.y, width: bottomRight.x - topLeft.x,
		height: bottomRight.y - topLeft.y, document: targetDocument
	};
}
