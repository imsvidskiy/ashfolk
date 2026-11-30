import {
  abs,
  dot,
  Fn,
  float,
  fract,
  fwidth,
  If,
  length,
  max,
  mix,
  mx_noise_float,
  smoothstep,
  time,
  vec2,
  vec3,
} from "three/tsl";
import type { Node } from "three/webgpu";

const SWASH_REACH = 3.2;
const SWASH_NEAR = 240;
const SWASH_FAR = 850;

export function shoreSwash(
  point: Node<"vec2">,
  shoreDepth: Node<"float">,
  bankReach: Node<"float">,
  openWater: Node<"float">,
  viewDistance: Node<"float">
): Node<"float"> {
  return Fn(() => {
    const foam = float(0).toVar();
    const depthPerPixel = fwidth(shoreDepth);
    const metersPerPixel = max(length(fwidth(point)), 0.001);
    const bankSlope = depthPerPixel.div(metersPerPixel).clamp(0.12, 2.5);
    const fromBank = shoreDepth.div(bankSlope).toVar();
    const visibility = smoothstep(SWASH_NEAR, SWASH_FAR, viewDistance)
      .oneMinus()
      .mul(smoothstep(0, 0.14, bankReach))
      .mul(openWater);

    If(visibility.greaterThan(0).and(fromBank.greaterThan(0)).and(fromBank.lessThan(SWASH_REACH)), () => {
      const breaks = mx_noise_float(vec3(point.mul(0.105), time.mul(0.085)));
      const phase = fract(
        time
          .mul(0.19)
          .add(dot(point, vec2(0.011, -0.007)))
          .add(breaks.mul(0.42))
      );
      const front = mix(float(2.7), float(0.18), smoothstep(0.08, 0.86, phase));
      const gap = fromBank.sub(front);
      const width = metersPerPixel.min(0.45).add(0.36);
      const crest = smoothstep(width.mul(0.25), width, abs(gap)).oneMinus();
      const wash = smoothstep(0, 0.25, gap).mul(smoothstep(0.25, 1.1, gap).oneMinus());
      const life = smoothstep(0, 0.2, phase).mul(smoothstep(0.7, 1, phase).oneMinus());

      foam.assign(
        crest
          .mul(0.72)
          .add(wash.mul(0.19))
          .mul(life)
          .mul(smoothstep(-0.38, 0.3, breaks))
          .mul(visibility)
      );
    });

    return foam;
  })();
}
