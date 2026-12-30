export const DIRECTIONS = {
	LEFT: "LEFT",
	RIGHT: "RIGHT",
	UP: "UP",
	DOWN: "DOWN",
	CENTER: "CENTER",
};

export function normalizeDirectionLabel(label) {
	const normalized = String(label || "").toUpperCase();
	if (normalized === "CLOSED") return DIRECTIONS.CENTER;
	if (Object.prototype.hasOwnProperty.call(DIRECTIONS, normalized)) {
		return DIRECTIONS[normalized];
	}
	return null;
}

export function createFastDirectionalState() {
	return {
		stableDirection: DIRECTIONS.CENTER,
		candidateDirection: DIRECTIONS.CENTER,
		candidateSince: 0,
		lastCommandTime: 0,
		navLock: null,
		selectionStartTime: null,
		selectionTriggered: false,
		briefSelectionArmed: false,
	};
}
