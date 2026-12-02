import { abs, dot, Fn, float, fract, fwidth, If, mix, mx_noise_float, smoothstep, time, vec2, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";

const SWASH_DEPTH = 1.8;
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
    const width = fwidth(shoreDepth).min(0.25).add(0.2);
    const visibility = smoothstep(SWASH_NEAR, SWASH_FAR, viewDistance)
      .oneMinus()
      .mul(smoothstep(0, 0.14, bankReach))
      .mul(openWater);

    If(visibility.greaterThan(0).and(shoreDepth.greaterThan(0)).and(shoreDepth.lessThan(SWASH_DEPTH)), () => {
      const breaks = mx_noise_float(vec3(point.mul(0.105), time.mul(0.085)));
      const phase = fract(
        time
          .mul(0.19)
          .add(dot(point, vec2(0.011, -0.007)))
          .add(breaks.mul(0.42))
      );
      const front = mix(float(1.5), float(0.1), smoothstep(0.08, 0.86, phase));
      const gap = shoreDepth.sub(front);
      const crest = smoothstep(width.mul(0.25), width, abs(gap)).oneMinus();
      const wash = smoothstep(0, 0.14, gap).mul(smoothstep(0.14, 0.6, gap).oneMinus());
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
