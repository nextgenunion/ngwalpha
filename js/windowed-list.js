// Large catalogs use fixed-height rows so the scroll rail can address any song
// before its button exists. Short lists retain their ordinary flowing layout.
function mountSongWindow(list, scroller, songs, buildRow) {
  const controller = new AbortController();
  const options = { signal: controller.signal, passive: true };
  let first = -1, last = -1, columns = 1, stride = 72;
  const rowNodes = new Map();
  list.classList.add('windowed-list');
  function draw() {
    if (!scroller.clientHeight) return;
    const style = getComputedStyle(list);
    columns = style.display === 'grid' ? style.gridTemplateColumns.split(' ').length : 1;
    const height = parseFloat(style.getPropertyValue('--window-row')) || 64;
    stride = height + (style.display === 'grid' ? parseFloat(style.rowGap) || 0 : 0);
    const offset = scroller.getBoundingClientRect().top - list.getBoundingClientRect().top;
    const lines = Math.ceil(songs.length / columns);
    const start = Math.max(0, Math.min(lines - 1, Math.floor(offset / stride) - 8));
    const end = Math.min(lines, start + Math.ceil(scroller.clientHeight / stride) + 20);
    const from = start * columns, to = Math.min(songs.length, end * columns);
    list.style.paddingTop = start * stride + 'px';
    list.style.paddingBottom = (lines - end) * stride + 'px';
    if (from === first && to === last) return;
    first = from; last = to;
    for (const [index, node] of rowNodes) {
      if (index < from || index >= to) { node.remove(); rowNodes.delete(index); }
    }
    let next = null;
    for (let index = to - 1; index >= from; index--) {
      let node = rowNodes.get(index);
      if (!node) {
        node = buildRow(songs[index]);
        node.dataset.songIndex = index;
        node.setAttribute('aria-posinset', index + 1);
        node.setAttribute('aria-setsize', songs.length);
        list.insertBefore(node, next);
        rowNodes.set(index, node);
      }
      next = node;
    }
  }
  list.replaceChildren();
  const observer = new ResizeObserver(draw);
  observer.observe(scroller);
  scroller.addEventListener('scroll', draw, options);
  list.addEventListener('keydown', event => {
    const index = Number(event.target.closest('[data-song-index]')?.dataset.songIndex);
    const step = event.key === 'ArrowDown' ? columns : event.key === 'ArrowUp' ? -columns
      : event.key === 'Tab' ? (event.shiftKey ? -1 : 1) : 0;
    const target = index + step;
    if (!step || !Number.isInteger(index) || target < 0 || target >= songs.length) return;
    event.preventDefault();
    if (!rowNodes.has(target)) {
      scroller.scrollTop += list.getBoundingClientRect().top - scroller.getBoundingClientRect().top + Math.floor(target / columns) * stride;
      draw();
    }
    rowNodes.get(target)?.querySelector('button')?.focus();
  }, { signal: controller.signal });
  list.songWindow = {
    indexAt(y, ratio) {
      const offset = y - list.getBoundingClientRect().top;
      if (offset < 0) return -1;
      return Math.min(songs.length - 1, Math.floor(offset / stride) * columns + Math.min(columns - 1, Math.floor(ratio * columns)));
    },
    close() {
      controller.abort();
      observer.disconnect();
      list.style.paddingTop = list.style.paddingBottom = '';
      list.classList.remove('windowed-list');
      list.songWindow = null;
    }
  };
  draw();
}
