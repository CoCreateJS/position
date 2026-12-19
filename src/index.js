import observer from "@cocreate/observer";
import { normalizeEvent } from "./helpers/events.js";
import "./index.css";

const isTopLevel = window === window.top;

const draggableSelector = "[draggable], [draggable-query], [clonable-query]";
const snappableSelector = "[droppable-query], [snappable-query], [position-reference]";
const placementSelector = "[position-query], [position-element], [position-events], [position-box]";
const dragScopeSelector = [
	"[droppable-query][draggable-query]",
	"[droppable-query][clonable-query]",
	"[snappable-query][draggable-query]",
	"[snappable-query][clonable-query]"
].join(", ");
const initiatedEvents = new WeakSet();

let draggablePromise;
let snappablePromise;
let placementPromise;

function load(getPromise, setPromise, importer) {
	if (!isTopLevel) return Promise.resolve();
	let promise = getPromise();
	if (!promise) {
		promise = importer()
			.then(module => module.default || module)
			.catch(error => {
				setPromise(undefined);
				throw error;
			});
	}
	setPromise(promise);
	return promise;
}

/**
 *
 * @public
 * @environment client
 */
function loadDraggable() {
	return load(() => draggablePromise, value => { draggablePromise = value; },
		() => import(/* webpackChunkName: "position-draggable" */ "./draggable.js"));
}

/**
 *
 * @public
 * @environment client
 */
function loadSnappable() {
	return load(() => snappablePromise, value => { snappablePromise = value; },
		() => import(/* webpackChunkName: "position-snappable" */ "./snappable.js"));
}

/**
 *
 * @public
 * @environment client
 */
function loadPlacement() {
	return load(() => placementPromise, value => { placementPromise = value; },
		() => import(/* webpackChunkName: "position-placement" */ "./position.js"));
}

function eventPath(target, doc) {
	const path = [];
	for (let element = target?.nodeType === 1 ? target : target?.parentElement;
		element && element.ownerDocument === doc;
		element = element.parentElement) path.push(element);
	return path;
}

function resolveDrag(event) {
	const pointer = normalizeEvent(event);
	const target = pointer.target;
	const doc = target?.ownerDocument || pointer.document || document;
	const path = eventPath(target, doc);
	if (!path.length) return null;
	const scopes = path.filter(node => node.matches(dragScopeSelector));
	const element = path.find(node => {
		if (!node.matches("[draggable]") &&
			!(node.position?._positionController && node.position.explicitDraggable === true)) return false;
		const handle = node.querySelector("[drag-handle]");
		return !handle || handle === target || handle.contains(target);
	});
	if (!element && !scopes.length) return null;
	return {
		pointer,
		path,
		scopes,
		element,
		needsSnappable: scopes.length > 0 || path.some(node => node.matches("[droppable-query], [snappable-query], [position-reference]"))
	};
}

async function initiateDrag(event) {
	if (!isTopLevel || initiatedEvents.has(event)) return;
	const resolved = resolveDrag(event);
	if (!resolved) return;
	initiatedEvents.add(event);
	const { pointer } = resolved;
	const controller = new AbortController();
	let released = false;
	const release = () => { released = true; controller.abort(); };
	for (const type of ["mouseup", "touchend", "touchcancel"])
		document.addEventListener(type, release, { capture: true, once: true, signal: controller.signal });

	try {
		const [draggable, snappable] = await Promise.all([
			loadDraggable(),
			resolved.needsSnappable ? loadSnappable() : Promise.resolve(null)
		]);
		if (released || !draggable) return;
		if (snappable && resolved.scopes.length) {
			for (const scope of resolved.scopes) {
				if (snappable.initiateScopeDrag(scope, pointer)) return;
			}
		}
		if (!resolved.element) return;
		const position = draggable.initElement(resolved.element, {
			draggable: true,
			dragScope: null,
			delegated: false,
			dragType: "draggable"
		});
		Object.assign(position.options, {
			draggable: true,
			dragScope: null,
			delegated: false,
			dragType: "draggable"
		});
		pointer.__positionDelegated = false;
		pointer.__positionHandled = true;
		position._handlePointerDown(pointer);
	} catch (error) {
		reportError(resolved.element, error, "draggable");
	} finally {
		controller.abort();
	}
}

if (isTopLevel) {
	document.addEventListener("mousedown", initiateDrag, true);
	document.addEventListener("touchstart", initiateDrag, { capture: true, passive: false });
}

function reportError(element, error, feature) {
	const EventConstructor = element?.ownerDocument?.defaultView?.CustomEvent || CustomEvent;
	element?.dispatchEvent(new EventConstructor("position-error", {
		bubbles: true,
		detail: { error, feature }
	}));
}

function loadForMutation({ target, attributeName }) {
	if (target?.matches?.(draggableSelector) || attributeName === "draggable")
		loadDraggable().catch(error => reportError(target, error, "draggable"));
	if (target?.matches?.(snappableSelector) || ["draggable-query", "clonable-query", "droppable-query", "snappable-query", "position-reference"].includes(attributeName))
		loadSnappable().catch(error => reportError(target, error, "snappable"));
	if (target?.matches?.(placementSelector) || ["position-query", "position-element", "position-events", "position-box"].includes(attributeName))
		loadPlacement().catch(error => reportError(target, error, "placement"));
}

if (isTopLevel) observer.init([
	{
		name: "CoCreatePositionLoaderAddedNodes",
		types: ["addedNodes"],
		selector: [draggableSelector, snappableSelector, placementSelector].join(", "),
		callback: loadForMutation
	},
	{
		name: "CoCreatePositionLoaderAttributes",
		types: ["attributes"],
		attributeFilter: ["draggable", "draggable-query", "clonable-query", "droppable-query", "snappable-query", "position-reference", "position-query", "position-element", "position-events", "position-box"],
		selector: [draggableSelector, snappableSelector, placementSelector].join(", "),
		callback: loadForMutation
	}
]);

function start() {
	if (!isTopLevel) return;
	if (document.querySelector(draggableSelector)) loadDraggable().catch(() => {});
	if (document.querySelector(snappableSelector)) loadSnappable().catch(() => {});
	if (document.querySelector(placementSelector)) loadPlacement().catch(() => {});
}

start();

/** Load and initialize the requested position feature modules.  * @public
 * @environment client
 */
export function init() {
	start();
	return Promise.all([draggablePromise, snappablePromise, placementPromise].filter(Boolean));
}

/**
 *
 * @public
 * @environment client
 */
export function initElement(element, options) {
	return loadDraggable().then(module => {
		const position = module?.initElement(element, options);
		if (position) position.explicitDraggable = options?.draggable;
		return position;
	});
}

/**
 *
 * @public
 * @environment client
 */
export function initElements(elements) {
	return loadDraggable().then(module => module?.initElements(elements));
}

export { loadDraggable, loadSnappable, loadPlacement };

export default { init, initElement, initElements, loadDraggable, loadSnappable, loadPlacement };

/**
 *
 * @name clonable-query
 * @kind attribute
 * @environment client
 */

/**
 *
 * @name draggable
 * @kind attribute
 * @environment client
 */

/**
 *
 * @name draggable-query
 * @kind attribute
 * @environment client
 */

/**
 *
 * @name droppable-query
 * @kind attribute
 * @environment client
 */

/**
 *
 * @name position-box
 * @kind attribute
 * @environment client
 */

/**
 *
 * @name position-element
 * @kind attribute
 * @environment client
 */

/**
 *
 * @name position-events
 * @kind attribute
 * @environment client
 */

/**
 *
 * @name position-query
 * @kind attribute
 * @environment client
 */

/**
 *
 * @name position-reference
 * @kind attribute
 * @environment client
 */

/**
 *
 * @name snappable-query
 * @kind attribute
 * @environment client
 */

/**
 * Declarative DOM positioning, dragging, snapping, and drag-and-drop for web interfaces.
 *
 * @module position
 * @environment client
 */

/**
 * Declarative selectors recognized by this module.
 *
 * @name declarative-selectors
 * @kind member
 * @selectors
 * @environment client
 * @example
 * ```json
 * [
 *   "[draggable], [draggable-query], [clonable-query]",
 *   "[droppable-query], [snappable-query], [position-reference]",
 *   "[position-query], [position-element], [position-events], [position-box]"
 * ]
 * ```
 */
