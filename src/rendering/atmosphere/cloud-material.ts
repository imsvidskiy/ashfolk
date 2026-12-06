import {
  abs,
  attribute,
  cameraPosition,
  clamp,
  dot,
  Fn,
  float,
  max,
  mix,
  mx_noise_float,
  normalize,
  normalLocal,
  normalWorld,
  positionLocal,
  positionWorld,
  pow,
  smoothstep,
  uniform,
  varying,
  vec3,
} from "three/tsl";
import { Color, MeshStandardNodeMaterial, Vector3 } from "three/webgpu";
import { dissolveNearCamera } from "../camera-fade.ts";
import { brightenHighlighted } from "../highlight.ts";
import { rotateAroundUp } from "../node-helpers.ts";

const SUNLIT_WHITE = vec3(1.04, 1.02, 0.99);
const PORCELAIN_WHITE = vec3(0.9, 0.93, 0.97);
const STORM_BELLY = vec3(0.075, 0.088, 0.11);
const LIGHTNING_COLOR = vec3(0.76, 0.86, 1);
const LUMINANCE_WEIGHTS = vec3(0.2126, 0.7152, 0.0722);

const MINIMUM_SCALE = 0.001;
const WRAP_OFFSET = 0.45;
const WRAP_POWER = 1.12;
const BRUSH_FREQUENCY = 2.8;
const BRUSH_AMPLITUDE = 0.035;
const SILVER_LINING_EXPONENT = 4.5;
const RIM_EXPONENT = 2.1;
const DIRECT_LIGHT_SHARE = 0.26;
const HIGHLIGHT_SCALE = 0.62;
const CLOUD_ROUGHNESS = 0.96;

export class CloudLook {
  readonly ambientSkyColor = uniform(new Color(0xb6_d2_ee));
  readonly daylight = uniform(1);
  readonly flash = uniform(0);
  readonly gloom = uniform(0);
  readonly horizonColor = uniform(new Color(0xcf_e2_f0));
  readonly lightDirection = uniform(new Vector3(0.26, 0.72, 0.65).normalize());
  readonly overcast = uniform(0);
  readonly storm = uniform(0);
  readonly sunlightColor = uniform(new Color(0xff_f4_e4));
  readonly zenithColor = uniform(new Color(0x4c_8c_d6));
}

export function createCloudMaterial(look: CloudLook): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial();
  const placement = attribute("cloudPlacement", "vec4");
  const scale = attribute("cloudScale", "vec4");
  const instanceLook = attribute("cloudLook", "vec4");
  const heightAttribute = attribute("cloudHeight", "float");
  const occlusionAttribute = attribute("cloudOcclusion", "float");

  material.positionNode = Fn(() => {
    const safeScale = max(scale.xyz, vec3(MINIMUM_SCALE));
    const scaledNormal = normalize(normalLocal.div(safeScale));

    normalLocal.assign(rotateAroundUp(scaledNormal, placement.w));

    return rotateAroundUp(positionLocal.mul(scale.xyz), placement.w).add(placement.xyz);
  })();

  const localPoint = varying(positionLocal, "cloudLocalPoint");
  const height = varying(heightAttribute, "cloudHeightVarying");
  const occlusion = varying(occlusionAttribute, "cloudOcclusionVarying");
  const visibility = varying(instanceLook.x, "cloudVisibility");
  const highlight = varying(instanceLook.y, "cloudHighlight");
  const thickness = varying(instanceLook.z, "cloudThickness");
  const tint = varying(instanceLook.w, "cloudTint");
  const phase = varying(scale.w, "cloudPhase");

  const worldNormal = normalize(normalWorld);
  const warmth = clamp(look.sunlightColor.r.sub(look.sunlightColor.b), 0, 1);
  const weatherDarkening = clamp(float(1).sub(look.gloom.mul(0.36)).sub(look.storm.mul(0.2)), 0.34, 1);
  const dayFactor = mix(float(0.18), float(1), look.daylight);

  const dayCrown = mix(SUNLIT_WHITE, look.sunlightColor.rgb, clamp(float(0.42).add(warmth.mul(0.46)), 0.42, 0.86));
  const overcastCrown = mix(look.horizonColor.rgb, look.sunlightColor.rgb, 0.42);
  const litCrown = mix(dayCrown, overcastCrown, look.overcast.mul(0.72)).mul(weatherDarkening);
  const nightCrown = mix(look.ambientSkyColor.rgb, look.sunlightColor.rgb, 0.55).mul(0.45);
  const crownColor = mix(nightCrown, litCrown, look.daylight);

  const dayMidtone = mix(PORCELAIN_WHITE, look.horizonColor.rgb, 0.55).mul(weatherDarkening);
  const midtoneColor = mix(look.ambientSkyColor.rgb.mul(0.32), dayMidtone, look.daylight);

  const skyBelly = mix(look.zenithColor.rgb, look.ambientSkyColor.rgb, 0.55);
  const bellyLuminance = dot(skyBelly, LUMINANCE_WEIGHTS);
  const slateBelly = mix(skyBelly, vec3(bellyLuminance), 0.28);
  const sunsetBelly = mix(slateBelly, look.horizonColor.rgb, warmth.mul(0.22));
  const thickDarkening = mix(float(0.86), float(0.72), thickness);
  const stormWeight = clamp(look.gloom.mul(0.6).add(look.storm.mul(0.55)), 0, 1);
  const dayBelly = mix(
    sunsetBelly.mul(thickDarkening),
    STORM_BELLY,
    stormWeight.mul(mix(float(0.45), float(0.92), thickness))
  );
  const nightBelly = mix(look.zenithColor.rgb, look.horizonColor.rgb, 0.45).mul(0.75);
  const bellyColor = mix(nightBelly, dayBelly, look.daylight);
  const creviceColor = bellyColor.mul(mix(float(0.68), float(0.5), thickness));

  const noiseSeed = vec3(phase.mul(9.7), phase.mul(5.3), phase.mul(7.1));
  const brush = mx_noise_float(localPoint.mul(BRUSH_FREQUENCY).add(noiseSeed)).mul(BRUSH_AMPLITUDE);
  const heightLift = clamp(height.add(brush), 0, 1);

  const wrappedSun = pow(
    clamp(
      dot(worldNormal, look.lightDirection)
        .add(WRAP_OFFSET)
        .div(1 + WRAP_OFFSET),
      0,
      1
    ),
    WRAP_POWER
  );
  const upward = clamp(worldNormal.y.mul(0.5).add(0.5), 0, 1);
  const sunLift = wrappedSun.mul(mix(float(0.46), float(1), heightLift)).mul(mix(float(1), float(0.42), look.overcast));
  const diffuseTone = sunLift
    .mul(0.62)
    .add(heightLift.mul(0.28))
    .add(upward.mul(0.18))
    .mul(mix(float(0.46), float(1), occlusion));
  const airyLift = float(1).sub(thickness).mul(0.18).mul(occlusion);
  const tone = clamp(diffuseTone.add(airyLift), 0, 1);

  const shadedBelly = mix(creviceColor, bellyColor, smoothstep(0.22, 0.88, occlusion));
  const lowerTone = mix(shadedBelly, midtoneColor, smoothstep(0.08, 0.56, tone));
  const cloudTint = mix(float(0.95), float(1.05), tint);
  const cloudTone = mix(lowerTone, crownColor, smoothstep(0.42, 0.9, tone)).mul(cloudTint);

  const towardCloud = normalize(positionWorld.sub(cameraPosition));
  const backlit = pow(max(dot(towardCloud, look.lightDirection), 0), SILVER_LINING_EXPONENT);
  const rimEdge = pow(clamp(float(1).sub(abs(dot(worldNormal, towardCloud))), 0, 1), RIM_EXPONENT);
  const silverLining = look.sunlightColor.rgb.mul(
    backlit
      .mul(rimEdge)
      .mul(mix(float(0.38), float(0.12), look.gloom))
      .mul(dayFactor)
      .mul(heightLift.mul(0.65).add(0.35))
  );

  const bellyMask = float(1)
    .sub(height.mul(0.72))
    .mul(float(0.45).add(float(1).sub(occlusion).mul(0.55)));
  const lightningGlow = LIGHTNING_COLOR.mul(look.flash)
    .mul(float(0.45).add(look.storm.mul(0.95)))
    .mul(bellyMask)
    .mul(thickness);

  const scatterShare = mix(float(0.78), float(0.64), look.daylight.mul(float(1).sub(look.overcast.mul(0.6))));
  const highlightAmount = highlight.mul(HIGHLIGHT_SCALE);

  material.colorNode = brightenHighlighted(cloudTone.mul(DIRECT_LIGHT_SHARE), highlightAmount);
  material.emissiveNode = brightenHighlighted(
    cloudTone.mul(scatterShare).add(silverLining).add(lightningGlow),
    highlightAmount
  );
  material.roughnessNode = float(CLOUD_ROUGHNESS);
  material.metalnessNode = float(0);

  dissolveNearCamera(material, visibility);

  return material;
}
