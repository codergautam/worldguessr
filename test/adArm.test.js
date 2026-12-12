import { describe, it, expect, beforeEach, vi } from "vitest";

const DESKTOP_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0";
const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile";

function setup({ tz, ua, touch = 0, stored = null, random = 0.1 }) {
  const store = new Map(stored ? [["wg_ad_arm", stored]] : []);
  vi.stubGlobal("localStorage", {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  });
  vi.stubGlobal("navigator", { userAgent: ua, maxTouchPoints: touch });
  const gtag = vi.fn();
  vi.stubGlobal("window", { gtag });
  vi.spyOn(Intl, "DateTimeFormat").mockReturnValue({ resolvedOptions: () => ({ timeZone: tz }) });
  vi.spyOn(Math, "random").mockReturnValue(random);
  return { store, gtag };
}

async function freshArm() {
  vi.resetModules();
  vi.doMock("../components/utils/playwire", () => ({ loadRampScript: vi.fn(), preloadRampScript: vi.fn() }));
  return (await import("../components/utils/adArm")).getAdArm();
}

describe("getAdArm", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("splits US desktop players and remembers the arm", async () => {
    const { store, gtag } = setup({ tz: "America/Chicago", ua: DESKTOP_UA, random: 0.1 });
    expect(await freshArm()).toBe("infolinks");
    expect(store.get("wg_ad_arm")).toBe("infolinks");
    expect(gtag).toHaveBeenCalledWith("set", "user_properties", { ad_arm: "infolinks" });
    setup({ tz: "America/Chicago", ua: DESKTOP_UA, random: 0.9 });
    expect(await freshArm()).toBe("playwire");
  });

  it("covers zone families like Indiana", async () => {
    setup({ tz: "America/Indiana/Indianapolis", ua: DESKTOP_UA });
    expect(await freshArm()).toBe("infolinks");
  });

  it("keeps everyone else on Playwire without assigning", async () => {
    for (const c of [
      { tz: "America/Toronto", ua: DESKTOP_UA },
      { tz: "Europe/London", ua: DESKTOP_UA },
      { tz: "America/New_York", ua: IPHONE_UA },
      { tz: "America/New_York", ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", touch: 5 },
    ]) {
      const { store, gtag } = setup(c);
      expect(await freshArm()).toBe("playwire");
      expect(store.has("wg_ad_arm")).toBe(false);
      expect(gtag).not.toHaveBeenCalled();
    }
  });

  it("keeps a stored arm", async () => {
    setup({ tz: "Europe/London", ua: DESKTOP_UA, stored: "infolinks" });
    expect(await freshArm()).toBe("infolinks");
  });

  async function freshStack() {
    setup({ tz: "Europe/London", ua: DESKTOP_UA });
    vi.resetModules();
    const loadRampScript = vi.fn();
    const preloadRampScript = vi.fn();
    vi.doMock("../components/utils/playwire", () => ({ loadRampScript, preloadRampScript }));
    const mod = await import("../components/utils/adArm");
    return { ...mod, loadRampScript, preloadRampScript };
  }

  it("starts the ad stack only once the gate is open and a slot exists", async () => {
    const { loadAdStack, preloadAdStack, noteAdSlot, loadRampScript, preloadRampScript } = await freshStack();

    preloadAdStack();
    loadAdStack();
    expect(preloadRampScript).toHaveBeenCalledOnce();
    expect(loadRampScript).not.toHaveBeenCalled();

    noteAdSlot();
    expect(loadRampScript).toHaveBeenCalledOnce();
    noteAdSlot();
    expect(loadRampScript).toHaveBeenCalledOnce();
  });

  it("waits for the gate when the slot comes first", async () => {
    const { loadAdStack, noteAdSlot, loadRampScript } = await freshStack();

    noteAdSlot();
    expect(loadRampScript).not.toHaveBeenCalled();
    loadAdStack();
    expect(loadRampScript).toHaveBeenCalledOnce();
  });

  it("starts on idle when a slot is coming, and not twice once one mounts", async () => {
    const { loadAdStack, noteAdSlot, adSlotComing, loadRampScript } = await freshStack();
    let idle = null;
    window.requestIdleCallback = (fn) => { idle = fn; };

    loadAdStack();
    adSlotComing();
    expect(loadRampScript).not.toHaveBeenCalled();
    idle();
    expect(loadRampScript).toHaveBeenCalledOnce();
    noteAdSlot();
    expect(loadRampScript).toHaveBeenCalledOnce();
  });

  it("opens the gate at page idle for the Infolinks arm, with no interaction", async () => {
    setup({ tz: "America/Chicago", ua: DESKTOP_UA, stored: "infolinks" });
    vi.resetModules();
    const loadRampScript = vi.fn();
    const preloadRampScript = vi.fn();
    const unlockInfolinks = vi.fn();
    const preloadInfolinks = vi.fn();
    vi.doMock("../components/utils/playwire", () => ({ loadRampScript, preloadRampScript }));
    vi.doMock("../components/utils/infolinks", () => ({ unlockInfolinks, preloadInfolinks }));
    const { preloadAdStack, noteAdSlot } = await import("../components/utils/adArm");

    preloadAdStack();
    expect(preloadInfolinks).toHaveBeenCalledOnce();
    expect(unlockInfolinks).not.toHaveBeenCalled();
    noteAdSlot();
    expect(unlockInfolinks).toHaveBeenCalledOnce();
    expect(loadRampScript).not.toHaveBeenCalled();
    vi.doUnmock("../components/utils/infolinks");
  });

  it("keeps the interaction gate for the Playwire arm at page idle", async () => {
    const { preloadAdStack, noteAdSlot, loadRampScript, preloadRampScript } = await freshStack();

    noteAdSlot();
    preloadAdStack();
    expect(preloadRampScript).toHaveBeenCalledOnce();
    expect(loadRampScript).not.toHaveBeenCalled();
  });
});
