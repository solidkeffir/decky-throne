// Runs the built panel (dist/index.js) with a tiny React and Decky stand-in and checks
// what it shows and which backend calls its buttons make. No Steam needed.
//   npm run build && node tests/test_panel.mjs [ru]
import assert from "node:assert";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const RU = process.argv[2] === "ru";
Object.defineProperty(globalThis, "navigator", { value: { language: RU ? "ru-RU" : "en-US" }, configurable: true });
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };
const realSetInterval = globalThis.setInterval;
globalThis.setInterval = () => 0; // the test refreshes by hand

// ---- a tiny React: enough for function components with hooks
let slots, cur, i;
const same = (a, b) => a && b && a.length === b.length && a.every((x, n) => Object.is(x, b[n]));
let effects = [];
globalThis.SP_REACT = {
  createContext: (v) => ({ v, Consumer: "ctx" }),
  createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
  useState(init) {
    const s = (cur[i++] ??= { v: typeof init === "function" ? init() : init });
    return [s.v, (v) => (s.v = typeof v === "function" ? v(s.v) : v)];
  },
  useRef(v) { return (cur[i++] ??= { current: v }); },
  useCallback(f, deps) {
    const s = (cur[i++] ??= {});
    if (!same(s.deps, deps)) Object.assign(s, { f, deps });
    return s.f;
  },
  useEffect(f, deps) {
    const s = (cur[i++] ??= {});
    if (!same(s.deps, deps)) { s.deps = deps; effects.push(f); }
  },
};
const jsx = (type, props) => ({ type, props: props ?? {} });
globalThis.SP_JSX = { jsx, jsxs: jsx, Fragment: "fragment" };

// ---- Decky
const calls = [], toasts = [];
let backend;
const names = ["ButtonItem", "ConfirmModal", "DialogButton", "DropdownItem", "Field", "Focusable", "ModalRoot", "PanelSection",
  "PanelSectionRow", "ProgressBarWithInfo", "TextField", "ToggleField"];
globalThis.DFL = { ...Object.fromEntries(names.map((n) => [n, n])), showModal() {}, staticClasses: {} };
globalThis.__DECKY_SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED_deckyLoaderAPIInit = {
  connect: () => ({
    _version: 2,
    callable: (name) => async (...a) => { calls.push([name, ...a]); return backend(name, a); },
    addEventListener() {}, removeEventListener() {}, toaster: { toast: (x) => toasts.push(x.body) },
  }),
};

const plugin = (await import(pathToFileURL(resolve("dist/index.js")).href)).default();

// ---- render to a flat list of {type, props, text}
function flat(node, path, out) {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (Array.isArray(node)) return node.map((n, k) => flat(n, `${path}.${n?.props?.key ?? k}`, out)).join("");
  if (typeof node !== "object") return String(node);
  if (typeof node.type === "function") {
    const key = `${path}/${node.type.name}`;
    const [pc, pi] = [cur, i];
    cur = slots[key] ??= []; i = 0;
    const r = node.type(node.props);
    [cur, i] = [pc, pi];
    return flat(r, key, out);
  }
  const text = [node.props.title, node.props.label, node.props.description]
    .map((x) => flat(x, path, out)).concat(flat(node.props.children, path, out)).filter(Boolean).join(" | ");
  out.push({ type: node.type, props: node.props, text });
  return text;
}
async function render() {
  let out;
  for (let k = 0; k < 6; k++) {
    out = []; effects = [];
    flat(plugin.content, "", out);
    for (const f of effects) f();
    await new Promise((r) => setTimeout(r, 5));
  }
  return out;
}
const find = (out, type, re) => out.find((n) => n.type === type && re.test(n.text));

// ---- a fake Throne
const world = (over = {}) => {
  const w = {
    state: {
      installed: true, version: "1.4.6", service: "active", api: "ok", error: "", busy: "", settings: { autoconnect: false },
      gui: false, plugin_version: "0.2.0", updates: { throne: "", plugin: "" },
      status: {
        state: "idle", profile: null, last_profile_id: -1, tun: true, tun_conflict: null, route: null, core: true,
        inbound: { enabled: true, address: "127.0.0.1", port: 2080 }, version: "1.4.6",
        capabilities: { tun: true, kill_switch: true, headless: true }, restart_needed: false, degraded: null,
        kill_switch: "off", kill_switch_error: null,
      },
    },
    settings: { sub_auto_update: 0, kill_switch: false },
    updateReply: { ok: true, status: 200, body: { update: { ok: true, added: 1, updated: 2, removed: 0 } } },
    ...over,
  };
  backend = (name, a) => {
    if (name === "get_state") return structuredClone(w.state);
    if (name === "update_plugin") return { ok: true, updated: true, version: "0.3.0" };
    if (name === "check_update") return { ok: true, throne: "", plugin: "" };
    if (name === "install") return { ok: true, version: "1.4.7" };
    if (name === "local_zip") return "";
    if (name !== "api") return { ok: true };
    const [method, path, body] = a;
    const ok = (b) => ({ ok: true, status: 200, body: b });
    if (path === "/v1/groups") return ok({ groups: [{ id: 1, name: "Sub", subscription: true, archived: false, profile_count: 1, updated_at: 0, route_id: -1, import_route: false }] });
    if (path === "/v1/routes") return ok({ routes: [] });
    if (path === "/v1/profiles") return ok({ profiles: [{ id: 5, group: 1, name: "Nox", type: "vless", latency_ms: 40, country: "IT", running: false }] });
    if (path === "/v1/settings") { if (method === "PUT") Object.assign(w.settings, body.settings); return ok({ settings: w.settings }); }
    if (path === "/v1/groups/1/update") return w.updateReply;
    return ok({});
  };
  slots = {}; calls.length = 0; toasts.length = 0;
  return w;
};
const click = async (n) => { assert(n, "no such button"); assert(!n.props.disabled, "disabled"); n.props.onClick(); await new Promise((r) => setTimeout(r, 20)); };
const T = (en, ru) => (RU ? ru : en);

// 1. nothing to update: no Updates section, footer names both versions
let w = world();
let out = await render();
assert(!find(out, "PanelSection", T(/^Updates/, /^Обновления/)));
assert(find(out, "PanelSection", T(/Plugin 0\.2\.0 · Throne 1\.4\.6/, /Плагин 0\.2\.0 · Throne 1\.4\.6/)));

// 2. both updates: two buttons, each calls its own backend method
w.state.updates = { throne: "1.4.7", plugin: "0.3.0" };
slots = {}; out = await render();
await click(find(out, "ButtonItem", T(/Update the plugin 0\.2\.0 → 0\.3\.0/, /Обновить плагин 0\.2\.0 → 0\.3\.0/)));
assert(calls.some((c) => c[0] === "update_plugin"));
assert(toasts.some((x) => /0\.3\.0/.test(x)), toasts);
out = await render();
await click(find(out, "ButtonItem", T(/Update Throne 1\.4\.6 → 1\.4\.7/, /Обновить Throne 1\.4\.6 → 1\.4\.7/)));
assert(calls.some((c) => c[0] === "install"));

// 3. a plugin update is offered even when Throne is not installed
w = world(); w.state.installed = false; w.state.status = null; w.state.updates.plugin = "0.3.0";
out = await render();
assert(find(out, "ButtonItem", /0\.2\.0 → 0\.3\.0/));

// 4. broken kill switch: explained, one button turns it off
w = world(); w.state.status.kill_switch = "failed"; w.state.status.kill_switch_error = "privilege"; w.settings.kill_switch = true;
out = await render();
await click(find(out, "ButtonItem", T(/Turn off the kill switch/, /Отключить kill switch/)));
assert.strictEqual(w.settings.kill_switch, false);
w = world(); w.state.status.kill_switch = "armed";
assert(!find(await render(), "ButtonItem", /kill switch/));

// 5. subscription auto-update
w = world(); out = await render();
let dd = find(out, "DropdownItem", T(/automatically/, /Автообновление/));
assert.deepStrictEqual(dd.props.rgOptions.map((o) => o.data), [0, 360, 720, 1440]);
dd.props.onChange({ data: 720 }); await new Promise((r) => setTimeout(r, 20));
assert.strictEqual(w.settings.sub_auto_update, 720);
w = world({ settings: { sub_auto_update: 45 } });
dd = find(await render(), "DropdownItem", T(/automatically/, /Автообновление/));
assert(dd.props.rgOptions.some((o) => o.data === 45 && /45/.test(o.label)));

// 6. why a subscription failed: both ways Throne reports it
const fails = [
  ["The server serves only apps that send their HWID; the group was left unchanged.", T(/device ID \(HWID\)\. In Desktop/, /просит ID устройства/)],
  ["The subscription's device limit is reached; the group was left unchanged.", T(/device limit is reached\. Remove/, /лимит устройств/)],
  ["HTTP 404", T(/If the link is right/, /Если ссылка верная/)],
];
for (const [message, re] of fails)
  for (const updateReply of [
    { ok: true, status: 200, body: { update: { ok: false, error: message } } },
    { ok: false, status: 502, code: "fetch_failed", message },
  ]) {
    world({ updateReply });
    out = await render();
    await click(find(out, "ButtonItem", T(/^Update subscription$/, /^Обновить подписку$/)));
    out = await render();
    assert(find(out, "Field", re), message);
  }
console.log(`ok: panel (${RU ? "ru" : "en"})`);
