(function () {
    "use strict";

    const vscode = acquireVsCodeApi();

    function byId(id) {
        return document.getElementById(id);
    }

    function setText(id, value) {
        const element = byId(id);
        if (element !== null && typeof value === "string") {
            element.textContent = value;
        }
    }

    function applyState(state) {
        if (state === null || typeof state !== "object") {
            return;
        }
        setText("total-value", state.total);
        setText("total-sessions", state.sessionCount);
        setText("completed-value", state.completed);
        setText("completed-sessions", state.completedCount);
        setText("active-value", state.active);
        setText("live-label", state.liveLabel);
        const indicator = byId("live-indicator");
        if (indicator !== null) {
            indicator.dataset.live = state.isLive === true ? "true" : "false";
        }
    }

    window.addEventListener("message", function (event) {
        const message = event.data;
        if (message === null || typeof message !== "object" || message.type !== "state") {
            return;
        }
        applyState(message.state);
    });

    vscode.postMessage({ type: "ready" });
})();
