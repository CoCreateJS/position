import Position from "./draggable/engine.js";

const selector = "[draggable]";

export function initElement(element, options = {}) {
	if (!element?.matches) return;
	const draggable = options.draggable ?? element.matches(selector);
	const previous = element.position;
	const dragScope = options.dragScope || null;

	if (!previous?._positionController) {
		const position = new Position(element, element.parentElement, {
			draggable,
			dragScope,
			delegated: options.delegated,
			...(options.dragType ? { dragType: options.dragType } : {})
		});
		if (previous?.place) position.place = previous.place;
		if (previous?.unplace) position.unplace = previous.unplace;
		position._positionController = true;
		element.position = position;
	} else {
		previous.options.draggable = draggable;
		previous.options.dragScope = dragScope;
		previous.options.delegated = !!options.delegated;
		if (options.dragType) previous.options.dragType = options.dragType;
	}
	return element.position;
}

export function initElements(elements) {
	for (const element of elements) initElement(element);
}

export function init() {
	initElements(document.querySelectorAll(selector));
}

export default { init, initElement, initElements };
