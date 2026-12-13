import { describe, it, expect, afterEach, vi } from "vitest";

describe("Playwire ad loading", () => {
  afterEach(() => vi.unstubAllGlobals());

  async function freshStack() {
    vi.stubGlobal("window", {});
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

  it("ignores a previous split-test assignment and loads Playwire", async () => {
    const { preloadAdStack, loadAdStack, noteAdSlot, preloadRampScript, loadRampScript } = await freshStack();
    const getItem = vi.fn(() => "legacy");
    vi.stubGlobal("localStorage", { getItem });

    preloadAdStack();
    noteAdSlot();
    expect(getItem).not.toHaveBeenCalled();
    expect(preloadRampScript).toHaveBeenCalledOnce();
    expect(loadRampScript).not.toHaveBeenCalled();
    loadAdStack();
    expect(loadRampScript).toHaveBeenCalledOnce();
  });

  it("keeps the interaction gate for Playwire at page idle", async () => {
    const { preloadAdStack, noteAdSlot, loadRampScript, preloadRampScript } = await freshStack();

    noteAdSlot();
    preloadAdStack();
    expect(preloadRampScript).toHaveBeenCalledOnce();
    expect(loadRampScript).not.toHaveBeenCalled();
  });
});
