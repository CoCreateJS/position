import { queryElements } from "@cocreate/utils";
import Position from "./draggable/engine.js";
import { initElement } from "./draggable.js";

const scopeSelector = [
	"[droppable-query][draggable-query]",
	"[droppable-query][clonable-query]",
	"[snappable-query][draggable-query]",
	"[snappable-query][clonable-query]"
].join(", ");

const snappableMethods = {
	_shouldDelegateDrag() {
		const scope = this.el.closest(scopeSelector);
		const draggableQuery = scope?.getAttribute("draggable-query");
		const clonableQuery = scope?.getAttribute("clonable-query");
		return !!((draggableQuery && queryElements({ element: scope, selector: draggableQuery }).includes(this.el)) ||
			(clonableQuery && queryElements({ element: scope, selector: clonableQuery }).includes(this.el)));
	},

	_initSnappableDrag() {
		const dropScope = this.dragScope?.hasAttribute("droppable-query")
			? this.dragScope
			: this.el.closest("[droppable-query]");
		const snapScope = this.dragScope?.hasAttribute("snappable-query")
			? this.dragScope
			: this.el.closest("[snappable-query]");
		this.dropQuerySelector = dropScope?.getAttribute("droppable-query") || null;
		this.snapQuerySelector = snapScope?.getAttribute("snappable-query") || null;
		this.referenceQuerySelector = this.dropQuerySelector || this.snapQuerySelector;
		this.referenceQueryElement = this.dropQuerySelector ? dropScope : snapScope;
		this.referenceQueryTargets = null;
		this.reference = null;
		this._clearSnappableState();
	},

	_updateSnappableReference(x, y, doc, hoveredElement) {
		if (!this._usesPositionReference()) return;
		this._updateReference(x, y, doc, hoveredElement);
	},

	_finishSnappableReference(event, reference) {
		if (event && this._usesPositionReference())
			this._updateReference(
				reference?.x ?? event.clientX,
				reference?.y ?? event.clientY,
				reference?.document ?? event.document ?? this.el.ownerDocument,
				reference?.element
			);
	},

	async _completeSnappableDrop() {
		try {
			if (this.dropQuerySelector) {
				const inserted = this.reference && await this._applyDrop();
				if (!inserted) this._restoreOriginalStyle();
				return inserted;
			} else if (this.snapQuerySelector && this.reference) {
				return await this._applyDrop();
			}
		} catch (error) {
			console.error(this.dropQuerySelector ? "Position drop failed:" : "Position snap failed:", error);
			if (this.dropQuerySelector) this._restoreOriginalStyle();
		}
	},

	_clearSnappableState() {
		this._removePositionMarker();
		this._setActiveDroppable(null);
	},

	_usesPositionReference() {
		return this.el.hasAttribute("position-reference") || !!this.referenceQuerySelector;
	},

	_setActiveDroppable(container) {
		if (this.activeDroppable === container) return;
		this.activeDroppable?.removeAttribute("droppable");
		this.activeDroppable = container || null;
		this.activeDroppable?.setAttribute("droppable", "");
	},

	_updateReference(x, y, doc, hoveredElement) {
		let candidate = hoveredElement || doc.elementsFromPoint(x, y).find(element =>
			element !== this.el && !this.el.contains(element));
		if (candidate === this.el || this.el.contains(candidate)) candidate = null;
		const hasContainerQuery = !!this.referenceQuerySelector;
		let element = candidate;
		let container = null;
		let isEmptyContainer = false;
		if (candidate && hasContainerQuery) {
			this.referenceQueryTargets ||= new Set(queryElements({
				element: this.referenceQueryElement || this.dragScope || this.el,
				selector: this.referenceQuerySelector
			}));
			container = candidate;
			while (container && !this.referenceQueryTargets.has(container)) container = container.parentElement;
			this._setActiveDroppable(container);

			if (!container) {
				element = null;
			} else if (!Array.prototype.some.call(container.children, child =>
				!child.hasAttribute("position-marker") && child !== this.el && !this.el.contains(child)
			)) {
				element = container;
				isEmptyContainer = true;
			} else {
				element = candidate === container ? null : candidate;
				while (element && element.parentElement !== container) element = element.parentElement;
				if (element?.hasAttribute("position-marker")) element = null;
				if (!element) {
					let closestDistance = Infinity;
					for (const child of container.children) {
						if (child.hasAttribute("position-marker") || child === this.el || this.el.contains(child)) continue;
						const rect = child.getBoundingClientRect();
						const dx = Math.max(rect.left - x, 0, x - rect.right);
						const dy = Math.max(rect.top - y, 0, y - rect.bottom);
						const distance = dx * dx + dy * dy;
						if (distance < closestDistance) {
							closestDistance = distance;
							element = child;
						}
					}
				}
			}
		} else {
			this._setActiveDroppable(null);
		}

		if (!element) {
			this._removePositionMarker();
			if (this.reference) {
				this.reference = null;
				this.createEvent("element-position-reference");
			}
			return;
		}

		const rect = element.getBoundingClientRect();
		const vertical = rect.height >= rect.width;
		const offset = vertical ? y - rect.top : x - rect.left;
		const size = vertical ? rect.height : rect.width;
		let position;
		if (isEmptyContainer) position = "afterbegin";
		else if (hasContainerQuery) position = offset < size / 2 ? "beforebegin" : "afterend";
		else {
			const edge = Math.min(size * 0.2, 24);
			if (offset < edge) position = "beforebegin";
			else if (offset > size - edge) position = "afterend";
			else position = offset < size / 2 ? "afterbegin" : "beforeend";
		}

		this.reference = { element, container: hasContainerQuery ? container : null, position, x, y, document: doc };
		this._updatePositionMarker(this.reference);
		this.createEvent("element-position-reference");
	},

	_updatePositionMarker(reference) {
		const doc = reference.document || this.el.ownerDocument;
		if (!this.positionMarker || this.positionMarker.ownerDocument !== doc) {
			this._removePositionMarker();
			const marker = this.el.cloneNode(true);
			const activationAttributes = ["draggable", "draggable-query", "clonable-query", "droppable-query", "snappable-query", "draggable-value", "clonable-value", "position-query", "position-element", "position-reference", "snapped", "position-marker"];
			for (const element of [marker, ...marker.querySelectorAll("*")]) {
				element.removeAttribute("id");
				element.removeAttribute("style");
				for (const attribute of activationAttributes) element.removeAttribute(attribute);
				element.classList.remove("position-moving", "position-moving-preview", "position-cloning");
			}
			marker.setAttribute("position-marker", "");
			marker.setAttribute("aria-hidden", "true");
			marker.setAttribute("inert", "");
			this.positionMarker = marker;
		}

		const marker = this.positionMarker;
		const alreadyPlaced = reference.position === "beforebegin"
			? marker.nextElementSibling === reference.element
			: reference.position === "afterend"
				? marker.previousElementSibling === reference.element
				: reference.position === "afterbegin"
					? marker.parentElement === reference.element && marker === reference.element.firstElementChild
					: marker.parentElement === reference.element && marker === reference.element.lastElementChild;
		if (!alreadyPlaced) {
			try {
				if (!reference.element.insertAdjacentElement(reference.position, marker))
					this._removePositionMarker();
			} catch (error) {
				this._removePositionMarker();
				console.error("Position marker failed:", error);
			}
		}
	},

	_removePositionMarker() {
		this.positionMarker?.remove();
		this.positionMarker = null;
	},

	async _applyDrop() {
		const { element, position } = this.reference || {};
		if (!element || !position || !this.referenceQuerySelector) return false;
		if (element === this.el || this.el.contains(element)) return false;
		const mode = this.dragType === "clonable" ? "clonable" : "draggable";
		const valueAttribute = `${mode}-value`;
		const attributeValue = this.el.getAttribute(valueAttribute);
		const hasValue = attributeValue !== null;
		this._restoreOriginalStyle();
		const value = attributeValue ?? (mode === "clonable" ? this.el.cloneNode(true) : this.el);
		if (typeof value !== "string" && value?.nodeType !== 1) return false;
		let inserted = true;
		if (typeof value === "string") {
			if (element.editor?.insertAdjacentHTML)
				await element.editor.insertAdjacentHTML(position, value);
			else element.insertAdjacentHTML(position, value);
		} else if (element.editor?.insertAdjacentElement) {
			inserted = await element.editor.insertAdjacentElement(position, value);
		} else {
			const editor = value.editor;
			inserted = element.insertAdjacentElement(position, editor ? value.cloneNode(true) : value);
			if (inserted && editor?.remove) {
				try {
					await editor.remove();
				} catch (error) {
					if (editor.element.editor.nodes.includes(editor)) {
						inserted.remove();
						throw error;
					}
					console.error("Position source removal failed:", error);
				}
			}
		}
		if (!inserted) return false;
		if (this.snapQuerySelector && mode === "draggable" && value === this.el) {
			if (inserted.editor?.removeAttribute)
				await inserted.editor.removeAttribute("style");
			else inserted.removeAttribute("style");
			if (inserted.editor?.setAttribute)
				await inserted.editor.setAttribute("snapped", "");
			else inserted.setAttribute("snapped", "");
		}
		if (mode === "draggable" && hasValue) {
			if (this.el.editor?.remove)
				await this.el.editor.remove();
			else this.el.remove();
		}
		const target = inserted === true ? element : inserted;
		this.createEvent("element-position-inserted", { type: mode, value, inserted, reference: this.reference }, target);
		return target;
	}
};

Object.assign(Position.prototype, snappableMethods);

export function initiateScopeDrag(scope, event) {
	if (!scope.matches(scopeSelector) || event.__positionHandled) return false;
	const draggableQuery = scope.getAttribute("draggable-query");
	const clonableQuery = scope.getAttribute("clonable-query");
	const draggableMatches = new Set(draggableQuery ? queryElements({ element: scope, selector: draggableQuery }) : []);
	const clonableMatches = new Set(clonableQuery ? queryElements({ element: scope, selector: clonableQuery }) : []);
	let element = event.target?.nodeType === 1 ? event.target : event.target?.parentElement;
	while (element && element !== scope && !draggableMatches.has(element) && !clonableMatches.has(element))
		element = element.parentElement;
	if (!element || element === scope) return false;
	const handle = element.querySelector("[drag-handle]");
	if (handle && handle !== event.target && !handle.contains(event.target)) return false;
	const dragType = clonableMatches.has(element) ? "clonable" : "draggable";
	const position = initElement(element, { draggable: true, dragScope: scope, dragType, delegated: true });
	event.__positionDelegated = true;
	event.__positionHandled = true;
	position._handlePointerDown(event);
	return true;
}

export default { initiateScopeDrag };
