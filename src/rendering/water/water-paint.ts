import {
  dot,
  Fn,
  float,
  floor,
  fract,
  If,
  max,
  mx_cell_noise_vec3,
  mx_noise_float,
  normalize,
  select,
  sin,
  smoothstep,
  time,
  vec2,
} from "three/tsl";
import type { Node } from "three/webgpu";

const RIPPLE_SPACING = 16;

export function surfaceWash(point: Node<"vec2">): Node<"float"> {
  const broad = mx_noise_float(vec2(point.x.mul(0.009).add(point.y.mul(0.004)), point.y.mul(0.022)));
  const grain = mx_noise_float(vec2(point.x.mul(0.024), point.y.mul(0.056).sub(point.x.mul(0.015))));
  const wash = broad.add(grain.mul(0.32));

  return smoothstep(-0.27, -0.15, wash)
    .mul(0.55)
    .add(smoothstep(0.14, 0.25, wash).mul(0.45));
}

export function rippleAt(
  point: Node<"vec2">,
  flow: Node<"vec2">,
  speed: Node<"float">,
  detail: Node<"float">
): Node<"float"> {
  return Fn(() => {
    const ripple = float(0).toVar();

    If(detail.greaterThan(0), () => {
      const row = point.y.div(RIPPLE_SPACING);
      const cell = vec2(point.x.div(RIPPLE_SPACING).add(sin(floor(row).mul(2.4))), row);
      const seed = mx_cell_noise_vec3(cell);
      const breeze = normalize(vec2(1, seed.y.mul(0.55).sub(0.42)));
      const heading = select(speed.greaterThan(0.002), flow.div(max(speed, 0.0001)), breeze);
      const across = vec2(heading.y.negate(), heading.x);

      const current = smoothstep(0.002, 0.12, speed);
      const phase = fract(time.mul(seed.x.mul(0.08).add(0.16)).add(seed.z));
      const center = seed.xy.sub(0.5).mul(0.28).add(0.5);
      const travel = phase.sub(0.5).mul(current.mul(0.13).add(0.07));
      const offset = fract(cell).sub(center).sub(heading.mul(travel));
      const along = dot(offset, heading);
      const side = dot(offset, across).add(along.mul(along).mul(0.34));
      const brush = vec2(along.div(seed.z.mul(0.12).add(0.13)), side.div(current.mul(0.018).add(0.022)));

      const silhouette = float(1).sub(smoothstep(0.5, 1, dot(brush, brush)));
      const life = phase.mul(float(1).sub(phase)).mul(4);

      const strength = smoothstep(0.12, 0.72, fract(dot(seed.xy, vec2(5.3, 8.9))))
        .add(current)
        .min(1);

      ripple.assign(silhouette.mul(life).mul(strength).mul(detail));
    });

    return ripple;
  })();
}
