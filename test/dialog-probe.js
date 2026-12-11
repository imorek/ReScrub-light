/* ===========================================================================
 * test/dialog-probe.js —— 对话框体检探针
 * ---------------------------------------------------------------------------
 * 干什么
 *   对 DIALOGS 里的每一支对话框调用 body() 与 onOpen()，把「打开对话框时才炸」
 *   的问题提前到加载期暴露。返回错误数组（空数组 = 全部健康）。
 *
 * 为什么独立一个文件
 *   smoke.js 的两条路径（jsdom 真机 / vm 零依赖）都要用它；独立出来避免嵌套
 *   模板字符串的转义地狱，也让本文件自身能被 node --check 检查。
 *
 * 依赖：运行前 11-dialogs.js 必须已加载（DIALOGS 已定义）。
 * 局限：DOM 桩只能证明「不抛引用错误」，不能证明交互正确——交互仍需人工验收。
 * =========================================================================== */
(function () {
  /* 最小 DOM 桩。querySelector 返回新节点而不是 null：真实 DOM 里这些选择器是能
     命中元素的，返回 null 会让大量 onOpen 误报。 */
  function node() {
    return {
      value: '', checked: false, style: {}, innerHTML: '', textContent: '', className: '',
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      addEventListener() {}, removeEventListener() {},
      querySelector: () => node(), querySelectorAll: () => [],
      getAttribute: () => null, setAttribute() {}, removeAttribute() {},
      appendChild() {}, insertBefore() {}, removeChild() {}, remove() {},
      focus() {}, blur() {}, closest: () => null, matches: () => false,
      children: [], childNodes: [], dataset: {}, parentNode: null
    };
  }
  const root = node();
  const out = [];
  const keys = Object.keys(DIALOGS || {});
  for (const k of keys) {
    const d = DIALOGS[k];
    if (!d) { out.push(k + '：注册项为空'); continue; }
    if (typeof d.title !== 'string') out.push(k + '：缺少 title');
    if (typeof d.body !== 'function') { out.push(k + '：缺少 body()'); continue; }
    try { d.body({}, root); }
    catch (err) { out.push(k + '.body(): ' + (err && err.message ? err.message : err)); continue; }
    try { if (typeof d.onOpen === 'function') d.onOpen(root, {}); }
    catch (err) { out.push(k + '.onOpen(): ' + (err && err.message ? err.message : err)); }
  }
  return out;
})()
