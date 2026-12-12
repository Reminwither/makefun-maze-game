/**
 * input.js — translates keyboard and pointer events into game actions.
 * One job: binding; it knows nothing about state, rendering or sound.
 */

const KEY_ACTIONS = {
  ArrowUp: 'up', KeyW: 'up',
  ArrowDown: 'down', KeyS: 'down',
  ArrowLeft: 'left', KeyA: 'left',
  ArrowRight: 'right', KeyD: 'right',
  Space: 'chalk',
  KeyR: 'rope',
  KeyP: 'pause',
  KeyM: 'mute',
  KeyN: 'newSeed',
  Enter: 'confirm',
};

/**
 * Attach listeners and return a detach function.
 * Pointer coordinates arrive in canvas drawing pixels so the rest of the game can use
 * one geometry regardless of CSS scaling or device pixel ratio.
 */
export function bindInput(canvas, handlers) {
  const onKeyDown = (event) => {
    const action = KEY_ACTIONS[event.code];
    if (!action) return;
    event.preventDefault();
    if (event.repeat && action !== 'up' && action !== 'down' && action !== 'left' && action !== 'right') return;

    switch (action) {
      case 'up': handlers.onMove(0, -1); break;
      case 'down': handlers.onMove(0, 1); break;
      case 'left': handlers.onMove(-1, 0); break;
      case 'right': handlers.onMove(1, 0); break;
      case 'chalk': handlers.onChalk(); break;
      case 'rope': handlers.onRope(); break;
      case 'pause': handlers.onPause(); break;
      case 'mute': handlers.onMute(); break;
      case 'newSeed': handlers.onNewSeed(); break;
      case 'confirm': handlers.onConfirm(); break;
      default: break;
    }
  };

  const onPointerDown = (event) => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const x = ((event.clientX - rect.left) / rect.width) * canvas.width;
    const y = ((event.clientY - rect.top) / rect.height) * canvas.height;
    handlers.onCanvasClick(x, y);
  };

  window.addEventListener('keydown', onKeyDown);
  canvas.addEventListener('pointerdown', onPointerDown);

  return () => {
    window.removeEventListener('keydown', onKeyDown);
    canvas.removeEventListener('pointerdown', onPointerDown);
  };
}
