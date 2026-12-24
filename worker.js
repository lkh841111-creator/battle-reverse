importScripts('engine.js');
onmessage = e => postMessage({ id: e.data.id, move: BR.chooseMove(e.data.state, e.data.level) });
