// Card News Importer — 로컬 서버(server.mjs)에서 PNG를 불러와 현재 페이지에 프레임으로 배치
figma.showUI(__html__, { width: 360, height: 300 });

figma.ui.onmessage = async (msg) => {
  if (msg.type !== 'import') return;

  const baseUrl = String(msg.baseUrl || '').replace(/\/+$/, '');
  const cols = Math.max(1, Math.min(10, Number(msg.cols) || 5));

  try {
    const manifestRes = await fetch(`${baseUrl}/manifest`);
    if (!manifestRes.ok) throw new Error(`manifest ${manifestRes.status}`);
    const { files, title, width, height } = await manifestRes.json();
    if (!Array.isArray(files) || files.length === 0) {
      throw new Error('카드가 없어요. 먼저 npm run run 을 돌려 output/card_*.png를 만들어 주세요.');
    }

    const CARD_W = Number(width) || 1080;
    const CARD_H = Number(height) || 1350;
    const GAP = 60;

    const originX = Math.round(figma.viewport.center.x - (cols * CARD_W + (cols - 1) * GAP) / 2);
    const originY = Math.round(figma.viewport.center.y - CARD_H / 2);

    const created = [];
    for (let i = 0; i < files.length; i++) {
      const name = files[i];
      figma.ui.postMessage({ type: 'progress', i: i + 1, total: files.length, name });

      const res = await fetch(`${baseUrl}/cards/${name}`);
      if (!res.ok) throw new Error(`${name} ${res.status}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const image = figma.createImage(bytes);

      const frame = figma.createFrame();
      frame.name = name.replace(/\.png$/, '');
      frame.resize(CARD_W, CARD_H);
      frame.x = originX + (i % cols) * (CARD_W + GAP);
      frame.y = originY + Math.floor(i / cols) * (CARD_H + GAP);
      frame.fills = [{ type: 'IMAGE', scaleMode: 'FILL', imageHash: image.hash }];
      created.push(frame);
    }

    const section = figma.createSection();
    section.name = title ? `Card News — ${title}` : `Card News ${new Date().toISOString().slice(0, 10)}`;
    for (const f of created) section.appendChild(f);

    figma.currentPage.selection = created;
    figma.viewport.scrollAndZoomIntoView(created);
    figma.notify(`${created.length}장 불러왔어요 ✓`);
    figma.ui.postMessage({ type: 'done', count: created.length });
  } catch (e) {
    figma.ui.postMessage({ type: 'error', message: e.message || String(e) });
  }
};
