import {
  DEFAULT_BUDGET_BYTES,
  type AnimationConfig,
  type AnimationStep,
  type FrameState,
} from "./types";
import { commMark } from "./comms";

// Timing constants (milliseconds)
const MS_PER_CHAR_TYPE = 80; // Time to type one character
const MS_PER_CHAR_DELETE = 40; // Time to delete one character (faster than typing)
const MS_PAUSE_BASE = 800; // Base pause duration between sections
const CURSOR_BLINK_MS = 300; // Cursor blink interval

export function generateAnimationSteps(
  config: AnimationConfig,
): AnimationStep[] {
  const steps: AnimationStep[] = [];
  const { introText, name, role, socials } = config;

  // Track current text after intro to know what to delete
  let currentSuffix = "";

  // Step 1: Type the intro
  steps.push({ type: "type", text: introText });

  // Step 2: Type name
  if (name) {
    steps.push({ type: "type", text: ` ${name}` });
    steps.push({ type: "pause", duration: 1 }); // 1x base pause
    currentSuffix = ` ${name}`;
  }

  // Step 3: Delete name, type role
  if (role) {
    if (currentSuffix) {
      steps.push({ type: "delete", count: currentSuffix.length });
    }
    steps.push({ type: "type", text: ` ${role}` });
    steps.push({ type: "pause", duration: 1 });
    currentSuffix = ` ${role}`;
  }

  // Step 4: Process each enabled social
  const enabledSocials = socials.filter((s) => s.enabled && s.handle.trim());
  for (const social of enabledSocials) {
    if (currentSuffix) {
      steps.push({ type: "delete", count: currentSuffix.length });
    }

    // The brand mark replaces the URL prefix that used to be typed out:
    // ` x.com/0xkniraj` becomes the X glyph followed by ` 0xkniraj`, which is
    // both shorter to type and unambiguous. The step carries the mark's *name*
    // rather than its geometry because a step is plain data the renderer looks
    // up; an unknown label resolves to the globe.
    const mark = commMark({ label: social.type }).name;
    const displayText = ` ${social.handle}`;
    steps.push({ type: "type", text: displayText, mark });
    steps.push({ type: "pause", duration: 1, mark });
    currentSuffix = displayText;
  }

  // Final pause before loop
  steps.push({ type: "pause", duration: 2 }); // 2x base pause

  return steps;
}

/**
 * Calculate the total duration of the animation in milliseconds
 */
export function calculateDurationMs(steps: AnimationStep[]): number {
  let duration = 0;

  for (const step of steps) {
    switch (step.type) {
      case "type":
        duration += step.text.length * MS_PER_CHAR_TYPE;
        break;
      case "delete":
        duration += step.count * MS_PER_CHAR_DELETE;
        break;
      case "append":
        duration += step.text.length * MS_PER_CHAR_TYPE;
        break;
      case "prepend":
        duration += step.text.length * MS_PER_CHAR_TYPE;
        break;
      case "pause":
        duration += step.duration * MS_PAUSE_BASE;
        break;
    }
  }

  return duration;
}

/**
 * Get the animation state at a specific time in milliseconds
 */
export function interpolateFrameAtTime(
  steps: AnimationStep[],
  timeMs: number,
): FrameState {
  let currentTimeMs = 0;
  let currentText = "";
  // Which brand mark belongs to the text currently on screen. A delete step
  // clears it, so the glyph leaves with the handle it labelled rather than
  // hanging over the intro.
  let currentMark: string | null = null;
  let currentMarkAt = 0;
  const cursorVisible = Math.floor(timeMs / CURSOR_BLINK_MS) % 2 === 0;

  for (const step of steps) {
    let stepDurationMs = 0;

    switch (step.type) {
      case "type": {
        stepDurationMs = step.text.length * MS_PER_CHAR_TYPE;
        // Where this step's text begins, which is where its mark belongs.
        const startIndex = currentText.length;
        if (timeMs < currentTimeMs + stepDurationMs) {
          const progress = timeMs - currentTimeMs;
          const charsTyped = Math.floor(progress / MS_PER_CHAR_TYPE);
          currentText += step.text.substring(0, charsTyped + 1);
          return {
            text: currentText,
            cursorVisible,
            backgroundFrame: Math.floor(timeMs / 16),
            mark: step.mark ?? null,
            markAt: startIndex,
          };
        }
        currentText += step.text;
        currentMark = step.mark ?? null;
        currentMarkAt = startIndex;
        break;
      }

      case "delete":
        stepDurationMs = step.count * MS_PER_CHAR_DELETE;
        if (timeMs < currentTimeMs + stepDurationMs) {
          const progress = timeMs - currentTimeMs;
          const charsDeleted = Math.min(
            Math.floor(progress / MS_PER_CHAR_DELETE) + 1,
            step.count,
          );
          const newLength = Math.max(0, currentText.length - charsDeleted);
          currentText = currentText.substring(0, newLength);
          // The mark sits at the head of the segment being deleted, so it is
          // the last thing to go — it survives until the backspaces have eaten
          // past `markAt`, the same way it appeared before the first character.
          const marked = currentMark !== null && newLength > currentMarkAt;
          return {
            text: currentText,
            cursorVisible,
            backgroundFrame: Math.floor(timeMs / 16),
            mark: marked ? currentMark : null,
            markAt: marked ? currentMarkAt : 0,
          };
        }
        currentText = currentText.substring(
          0,
          Math.max(0, currentText.length - step.count),
        );
        currentMark = null;
        currentMarkAt = 0;
        break;

      case "append":
        stepDurationMs = step.text.length * MS_PER_CHAR_TYPE;
        if (timeMs < currentTimeMs + stepDurationMs) {
          const progress = timeMs - currentTimeMs;
          const charsTyped = Math.floor(progress / MS_PER_CHAR_TYPE);
          const appendedText = step.text.substring(0, charsTyped + 1);
          return {
            text: currentText + appendedText,
            cursorVisible,
            backgroundFrame: Math.floor(timeMs / 16),
            mark: currentMark,
            markAt: currentMarkAt,
          };
        }
        currentText += step.text;
        break;

      case "prepend":
        stepDurationMs = step.text.length * MS_PER_CHAR_TYPE;
        if (timeMs < currentTimeMs + stepDurationMs) {
          const progress = timeMs - currentTimeMs;
          const charsTyped = Math.floor(progress / MS_PER_CHAR_TYPE);
          const prependedText = step.text.substring(
            step.text.length - charsTyped - 1,
          );
          return {
            text: prependedText + currentText,
            cursorVisible,
            backgroundFrame: Math.floor(timeMs / 16),
            mark: currentMark,
            markAt: currentMarkAt,
          };
        }
        currentText = step.text + currentText;
        break;

      case "pause":
        stepDurationMs = step.duration * MS_PAUSE_BASE;
        if (timeMs < currentTimeMs + stepDurationMs) {
          return {
            text: currentText,
            cursorVisible,
            backgroundFrame: Math.floor(timeMs / 16),
            mark: step.mark ?? currentMark,
            markAt: currentMarkAt,
          };
        }
        break;
    }

    currentTimeMs += stepDurationMs;
  }

  // If we've gone past all steps, return final state
  return {
    text: currentText,
    cursorVisible,
    backgroundFrame: Math.floor(timeMs / 16),
    mark: currentMark,
    markAt: currentMarkAt,
  };
}

export function getDefaultConfig(): AnimationConfig {
  return {
    introText: "Hey there! I am",
    name: "Niraj Kamdar",
    role: "Software Engineer",
    socials: [
      { type: "X", handle: "0xkniraj", enabled: true },
      { type: "SNS", handle: "0xkniraj.sol", enabled: true },
      { type: "ENS", handle: "0xkniraj.base", enabled: true },
    ],
    font: {
      family: "mono",
      size: 24,
      color: "#ffffff",
      bold: false,
      italic: false,
    },
    background: {
      type: "particle",
      colors: ["#9b5de5"],
      backdrop: "#0a0a0a",
      // Mid-scale on every knob, so the first thing anyone sees is the middle
      // of each range rather than an end of it.
      density: 50,
      speed: 50,
      scale: 50,
      width: 600,
      height: 200,
    },
    gif: {
      // Frames are the one cost nothing downstream can claw back, so this wants
      // to be as low as it can be — but 5 was below the floor. A background is
      // sampled at the frame rate, and at 5fps there is no sampling of drifting
      // motion that does not either crawl or strobe. 12 is where motion holds
      // together; below it, the size saved comes straight out of the animation.
      fps: 12,
      playbackSpeed: 1,
      budget: DEFAULT_BUDGET_BYTES,
      // Only read when the budget is off. These are a mild starting point for
      // hand-tuning, not what the budget path uses — it has its own ladder.
      compression: {
        enabled: true,
        lossy: 0,
        optimizationLevel: 3,
        colors: 256,
      },
    },
  };
}
