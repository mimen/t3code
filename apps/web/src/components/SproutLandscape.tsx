import { minuteTick } from "@t3tools/client-runtime/clock";
import type { EnvironmentIdentificationMode } from "@t3tools/contracts/settings";
import { useId, useSyncExternalStore } from "react";

import { isElectron } from "../env";

export function sproutLandscapeVariant(mode: EnvironmentIdentificationMode) {
  switch (mode) {
    case "artwork":
      return "auto";
    case "dev-artwork":
      return "day";
    case "nightly-artwork":
      return "night";
    case "pill":
    case "none":
      return null;
  }
}

function localScene() {
  const hour = new Date().getHours();
  return hour >= 6 && hour < 18 ? "day" : "night";
}

function AutomaticLandscape() {
  const variant = useSyncExternalStore(minuteTick.subscribe, localScene);
  return <Landscape variant={variant} />;
}

export function SproutLandscape({ variant }: { variant: "auto" | "day" | "night" }) {
  return variant === "auto" ? <AutomaticLandscape /> : <Landscape variant={variant} />;
}

const landscape = {
  soil: "#211b33",
  starlight: "#f6e5fb",
  firefly: "#efefa8",
  moon: "#e8fbb4",
  sun: "#ffdd92",
  spark: "#ecffbc",
  pine: "#26283c",
  grass: "#74955c",
  shoots: "#c4f679",
  night: { sky: "#3d305c", horizon: "#835d93", ridge: "#584476", foothills: "#383154" },
  day: { sky: "#50314b", horizon: "#ec976b", ridge: "#a85b5e", foothills: "#673952" },
} as const;

// Keep the horizon anchored to the right at two screen pixels per grid square.
// Wider sidebars reveal more sky instead of stretching the trees and moon.
function Landscape({ variant }: { variant: "day" | "night" }) {
  const id = useId();
  const scene = landscape[variant];
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-x-0 top-0 h-16 select-none overflow-hidden"
    >
      <svg
        className="size-full"
        style={{
          // Let the horizon crop at the right edge before the sun or moon reaches the controls.
          minWidth: `min(100% + 3.375rem, var(--workspace-titlebar-content-left) + ${isElectron ? "15.5rem" : "12rem"})`,
        }}
        data-stage-art={variant}
        preserveAspectRatio="xMaxYMin slice"
        shapeRendering="crispEdges"
        viewBox="-2048 0 2048 32"
      >
        <defs>
          <linearGradient
            id={id + "sky"}
            gradientUnits="userSpaceOnUse"
            x1="-93"
            x2="0"
            y1="-8"
            y2="26"
          >
            <stop stopColor={landscape.soil} />
            <stop offset=".55" stopColor={scene.sky} />
            <stop offset="1" stopColor={scene.horizon} />
          </linearGradient>
          <pattern id={id + "stars"} width="73" height="30" patternUnits="userSpaceOnUse">
            <path
              fill={landscape.starlight}
              opacity=".35"
              d="M3 5h1v1H3zM16 18h1v1h-1zM33 4h1v1h-1zM64 9h1v1h-1zM49 21h1v1h-1z"
            />
            <path
              fill={landscape.firefly}
              opacity=".65"
              d="M24 8h1v1h-1zM47 3h1v1h-1zM59 18h1v1h-1z"
            />
          </pattern>
          <path
            id={id + "pine"}
            d="M0 0h1v2h1v2h1v1H2v1h1v1h1v1H2v1h1v1h1v1h1v1H1v2H0v-2h-4v-1h1v-1h1V9h1V8h-2V7h1V6h1V5h-1V4h1V2h1z"
          />
          <pattern id={id + "soil"} width="37" height="32" patternUnits="userSpaceOnUse">
            <path
              style={{ fill: "var(--sidebar-stage-fade, var(--sidebar))" }}
              d="M0 26h5v-1h3v1h6v-2h4v1h2v1h3v1h4v-1h3v-1h4v1h3v6H0zM2 24h1v1H2zM10 24h1v1h-1zM18 22h1v1h-1zM26 25h1v1h-1zM32 23h1v1h-1z"
            />
            <path
              fill={landscape.soil}
              d="M0 27h1v1H0zM6 26h1v1H6zM9 28h1v1H9zM14 26h1v1h-1zM16 27h1v1h-1zM21 26h1v1h-1zM24 28h1v1h-1zM30 26h2v1h-2zM35 27h1v1h-1z"
            />
          </pattern>
        </defs>
        <path fill={`url(#${id}sky)`} d="M-2048 0H0v27h-2048z" />
        <path fill={`url(#${id}stars)`} d="M-2048 0H0v22h-2048z" />
        <g transform="translate(-64 0)">
          {variant === "night" ? (
            <path
              fill={landscape.moon}
              d="M32 4h3v1h-2v2h-1v3h1v1h2v1h3v-1h1v2h-2v1h-5v-1h-2v-2h-1V7h1V5h2z"
            />
          ) : (
            <path fill={landscape.sun} d="M32 6h5v1h2v2h1v5h-1v2h-2v1h-5v-1h-2v-2h-1V9h1V7h2z" />
          )}
          <path fill={landscape.spark} d="M14 6h1v1h1v1h-1v1h-1V8h-1V7h1zM51 4h1v1h-1z" />
          <path
            fill={scene.ridge}
            d="M0 20h8v-2h6v-2h4v-1h4v-2h5v2h3v1h6v2h4v-2h7v-3h6v-2h4V9h7v16H0z"
          />
          <path
            fill={scene.foothills}
            d="M-8 22H6v-2h8v-2h5v1h7v1h8v-1h5v-2h5v-1h7v-2h6v-2h7v14H-8z"
          />
          <g fill={landscape.pine}>
            <use href={`#${id}pine`} x="43" y="12" />
            <use href={`#${id}pine`} x="58" y="5" />
            <use href={`#${id}pine`} x="51" y="9" />
          </g>
          <path
            fill={landscape.grass}
            d="M-8 23h11v-1h9v-1h7v1h10v-1h9v-1h8v-2h8v-1h7v-1h3v8H-8z"
          />
          <path
            fill={landscape.soil}
            d="M-2048 24H2v-1h11v-1h5v1h12v-1h9v-1h8v-2h8v-1h7v-1h2v10h-2112z"
          />
          <path
            fill={landscape.shoots}
            d="M20 18h1v1h-1zM36 20h1v1h-1zM53 15h1v1h-1zM8 22h3v1H8zM48 18h2v1h-2z"
          />
        </g>
        <path fill={`url(#${id}soil)`} d="M-2048 0H0v32h-2048z" />
      </svg>
    </div>
  );
}
