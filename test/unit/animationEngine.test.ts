import { describe, it, expect } from "vitest";
import {
  generateAnimationSteps,
  calculateDurationMs,
  interpolateFrameAtTime,
  getDefaultConfig,
} from "../../src/lib/animationEngine";
import type { AnimationConfig } from "../../src/lib/types";

describe("animationEngine", () => {
  describe("getDefaultConfig", () => {
    it("returns default configuration", () => {
      const config = getDefaultConfig();

      expect(config.introText).toBe("Hey there! I am");
      expect(config.name).toBe("Niraj Kamdar");
      expect(config.role).toBe("Software Engineer");
      expect(config.socials).toHaveLength(3);
      expect(config.socials[0]).toEqual({
        type: "X",
        handle: "0xkniraj",
        enabled: true,
      });
      expect(config.font.family).toBe("mono");
      expect(config.font.size).toBe(24);
      expect(config.font.color).toBe("#ffffff");
      expect(config.background.type).toBe("particle");
      expect(config.background.colors).toEqual(["#9b5de5"]);
      expect(config.gif.fps).toBe(12);
      expect(config.gif.playbackSpeed).toBe(1);
    });
  });

  describe("generateAnimationSteps", () => {
    it("generates type step for intro", () => {
      const config = getDefaultConfig();
      const steps = generateAnimationSteps(config);

      expect(steps[0]).toEqual({ type: "type", text: "Hey there! I am" });
    });

    it("generates type step for name with space", () => {
      const config = getDefaultConfig();
      const steps = generateAnimationSteps(config);

      expect(steps[1]).toEqual({ type: "type", text: " Niraj Kamdar" });
    });

    it("generates delete step before typing role", () => {
      const config = getDefaultConfig();
      const steps = generateAnimationSteps(config);

      // After intro + name + pause, should delete name then type role
      const deleteStepIndex = steps.findIndex(
        (s, i) => s.type === "delete" && i > 2,
      );
      expect(deleteStepIndex).toBeGreaterThan(0);

      const deleteStep = steps[deleteStepIndex];
      expect(deleteStep.type === "delete" && deleteStep.count).toBe(13); // " Niraj Kamdar" length
    });

    it("types the bare handle and tags the step with a brand mark", () => {
      // The URL prefix used to be typed out as text. The mark carries that
      // meaning now, so the step is shorter and names the glyph to draw.
      const config: AnimationConfig = {
        ...getDefaultConfig(),
        role: "",
        socials: [{ type: "X", handle: "0xkniraj", enabled: true }],
      };
      const steps = generateAnimationSteps(config);

      const xStep = steps.find(
        (s) => s.type === "type" && s.text.includes("0xkniraj"),
      );
      expect(xStep).toBeDefined();
      expect(xStep?.type === "type" && xStep.text).toBe(" 0xkniraj");
      expect(xStep?.type === "type" && xStep.mark).toBe("XMark");
    });

    it("skips disabled socials", () => {
      const config: AnimationConfig = {
        ...getDefaultConfig(),
        role: "",
        socials: [
          { type: "X", handle: "0xkniraj", enabled: false },
          { type: "SNS", handle: "test.sol", enabled: true },
        ],
      };
      const steps = generateAnimationSteps(config);

      const xStep = steps.find(
        (s) => s.type === "type" && s.text.includes("0xkniraj"),
      );
      const snsStep = steps.find(
        (s) => s.type === "type" && s.text.includes(".sol"),
      );

      expect(xStep).toBeUndefined();
      expect(snsStep).toBeDefined();
    });

    it("skips socials with empty handles", () => {
      const config: AnimationConfig = {
        ...getDefaultConfig(),
        role: "",
        socials: [{ type: "X", handle: "", enabled: true }],
      };
      const steps = generateAnimationSteps(config);

      const xStep = steps.find((s) => s.type === "type" && s.mark === "XMark");
      expect(xStep).toBeUndefined();
    });

    it("gives every social its own mark", () => {
      const config: AnimationConfig = {
        ...getDefaultConfig(),
        role: "",
        socials: [
          { type: "X", handle: "test", enabled: true },
          { type: "SNS", handle: "test.sol", enabled: true },
          { type: "ENS", handle: "test.eth", enabled: true },
          { type: "YOUTUBE", handle: "test", enabled: true },
          { type: "GITHUB", handle: "test", enabled: true },
          { type: "TIKTOK", handle: "test", enabled: true },
        ],
      };
      const steps = generateAnimationSteps(config);
      const marks = steps.flatMap((s) =>
        s.type === "type" && s.mark ? [s.mark] : [],
      );

      expect(marks).toEqual([
        "XMark",
        "SolMark",
        "EthMark",
        "YoutubeMark",
        "GithubMark",
        "TiktokMark",
      ]);
    });

    it("falls back to a globe for a network it does not know", () => {
      const config: AnimationConfig = {
        ...getDefaultConfig(),
        role: "",
        socials: [{ type: "MASTODON", handle: "@me", enabled: true }],
      };
      const steps = generateAnimationSteps(config);
      const step = steps.find((s) => s.type === "type" && s.text === " @me");

      expect(step).toBeDefined();
      expect(step?.type === "type" && step.mark).toBe("Globe");
    });

    it("handles empty name gracefully", () => {
      const config: AnimationConfig = {
        ...getDefaultConfig(),
        name: "",
      };
      const steps = generateAnimationSteps(config);

      expect(steps.length).toBeGreaterThan(0);
      expect(steps[0]).toEqual({ type: "type", text: "Hey there! I am" });
    });
  });

  describe("calculateDurationMs", () => {
    it("calculates positive duration", () => {
      const config = getDefaultConfig();
      const steps = generateAnimationSteps(config);
      const durationMs = calculateDurationMs(steps);

      expect(durationMs).toBeGreaterThan(0);
    });

    it("duration scales with content length", () => {
      const shortConfig: AnimationConfig = {
        ...getDefaultConfig(),
        introText: "Hi",
        name: "",
        role: "",
        socials: [],
      };
      const longConfig: AnimationConfig = {
        ...getDefaultConfig(),
        introText: "Hello, welcome to my profile!",
        name: "Alexander",
        role: "Senior Software Engineer",
        socials: [],
      };

      const shortSteps = generateAnimationSteps(shortConfig);
      const longSteps = generateAnimationSteps(longConfig);

      const shortDuration = calculateDurationMs(shortSteps);
      const longDuration = calculateDurationMs(longSteps);

      expect(longDuration).toBeGreaterThan(shortDuration);
    });
  });

  describe("interpolateFrameAtTime marks", () => {
    const config: AnimationConfig = {
      ...getDefaultConfig(),
      introText: "Hey there! I am",
      name: "",
      role: "",
      socials: [{ type: "GITHUB", handle: "Niraj-Kamdar", enabled: true }],
    };

    it("reports the mark and where it belongs once the handle is typed", () => {
      const steps = generateAnimationSteps(config);
      // Intro is 15 chars at 80ms, the handle 13 more, then a pause.
      const frame = interpolateFrameAtTime(steps, 15 * 80 + 13 * 80 + 100);

      expect(frame.text).toBe("Hey there! I am Niraj-Kamdar");
      expect(frame.mark).toBe("GithubMark");
      // The glyph goes where the segment starts, not at the head of the line.
      expect(frame.markAt).toBe(15);
      expect(frame.text.slice(frame.markAt)).toBe(" Niraj-Kamdar");
    });

    it("has no mark while the intro alone is on screen", () => {
      const steps = generateAnimationSteps(config);
      const frame = interpolateFrameAtTime(steps, 200);

      expect(frame.mark).toBeNull();
    });

    const withTwo: AnimationConfig = {
      ...config,
      socials: [
        { type: "GITHUB", handle: "Niraj-Kamdar", enabled: true },
        { type: "X", handle: "0xkniraj", enabled: true },
      ],
    };
    // Intro (15 chars), handle (13), pause — the moment the delete begins.
    const deleteStartsAt = 15 * 80 + 13 * 80 + 800;

    it("keeps the mark while the handle it labels is still being deleted", () => {
      const steps = generateAnimationSteps(withTwo);
      // Two backspaces in: ` Niraj-Kamda` is still on screen under the glyph.
      const frame = interpolateFrameAtTime(steps, deleteStartsAt + 40);

      expect(frame.text).toBe("Hey there! I am Niraj-Kamd");
      expect(frame.mark).toBe("GithubMark");
      expect(frame.markAt).toBe(15);
    });

    it("drops the mark last, once the backspaces have eaten past it", () => {
      const steps = generateAnimationSteps(withTwo);
      // 12 of the segment's 13 chars gone, leaving only the space the mark
      // stands in for.
      const stillMarked = interpolateFrameAtTime(steps, deleteStartsAt + 11 * 40);
      expect(stillMarked.text).toBe("Hey there! I am ");
      expect(stillMarked.mark).toBe("GithubMark");

      // One more, and the segment is gone with its glyph.
      const gone = interpolateFrameAtTime(steps, deleteStartsAt + 12 * 40);
      expect(gone.text).toBe("Hey there! I am");
      expect(gone.mark).toBeNull();
      expect(gone.markAt).toBe(0);
    });
  });

  describe("interpolateFrameAtTime", () => {
    it("starts with partial text at time 0", () => {
      const config = getDefaultConfig();
      const steps = generateAnimationSteps(config);

      const frame = interpolateFrameAtTime(steps, 0);
      expect(frame.text.length).toBeLessThanOrEqual(1);
    });

    it("builds up text progressively", () => {
      const config = getDefaultConfig();
      const steps = generateAnimationSteps(config);

      const frame100ms = interpolateFrameAtTime(steps, 100);
      const frame500ms = interpolateFrameAtTime(steps, 500);

      expect(frame500ms.text.length).toBeGreaterThan(frame100ms.text.length);
    });

    it("toggles cursor visibility", () => {
      const config = getDefaultConfig();
      const steps = generateAnimationSteps(config);

      const frame0 = interpolateFrameAtTime(steps, 0);
      const frame300 = interpolateFrameAtTime(steps, 300);

      // Cursor blinks every 300ms
      expect(frame0.cursorVisible).not.toBe(frame300.cursorVisible);
    });

    it("includes background frame number", () => {
      const config = getDefaultConfig();
      const steps = generateAnimationSteps(config);

      const frame = interpolateFrameAtTime(steps, 1000);
      // backgroundFrame is timeMs / 16 (roughly 60fps for background)
      expect(frame.backgroundFrame).toBe(Math.floor(1000 / 16));
    });

    it("handles special characters in handles", () => {
      const config: AnimationConfig = {
        ...getDefaultConfig(),
        socials: [
          { type: "x", handle: "test-user_123", enabled: true },
          { type: "ens", handle: "test.subdomain", enabled: true },
        ],
      };
      const steps = generateAnimationSteps(config);
      const durationMs = calculateDurationMs(steps);

      const finalFrame = interpolateFrameAtTime(steps, durationMs - 1);
      expect(finalFrame.text).toBeDefined();
    });
  });
});
