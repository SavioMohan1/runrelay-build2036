import type { PointerEvent } from "react";

function tiltScene(event: PointerEvent<HTMLDivElement>) {
  if (event.pointerType !== "mouse" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const { currentTarget, clientX, clientY } = event;
  const box = currentTarget.getBoundingClientRect();
  const x = (clientX - box.left) / box.width - 0.5;
  const y = (clientY - box.top) / box.height - 0.5;
  currentTarget.style.setProperty("--tilt-x", `${(-y * 22).toFixed(2)}deg`);
  currentTarget.style.setProperty("--tilt-y", `${(x * 28).toFixed(2)}deg`);
}

function centerScene(event: PointerEvent<HTMLDivElement>) {
  event.currentTarget.style.removeProperty("--tilt-x");
  event.currentTarget.style.removeProperty("--tilt-y");
}

export function RelayScene({ status }: { status: "waiting" | "ready" | "review" }) {
  return (
    <div className="relay-scene" data-signal={status} aria-hidden="true"
      onPointerMove={tiltScene} onPointerLeave={centerScene}>
      <div className="scene-orbit" />
      <div className="scene-tilt">
        <div className="scene-board">
          <div className="board-traces" />
          <div className="board-ring" />
          <div className="board-node node-feed" />
          <div className="board-node node-reconcile" />
          <div className="board-node node-publish" />
          <div className="processor processor-base" />
          <div className="processor processor-layer" />
          <div className="processor processor-core">
            <div className="processor-mark"><i /><i /><i /></div>
          </div>
        </div>
      </div>
    </div>
  );
}
