import type { Appearance } from "@clerk/ui";
import { shadcn } from "@clerk/ui/themes";

export const clerkAppearance: Appearance = {
  theme: shadcn,
  variables: {
    colorPrimary: "#2f4a3c",
    colorBackground: "#fcfbf7",
    colorForeground: "#3f3a33",
    colorMutedForeground: "#5c564e",
    colorInput: "#ffffff",
    colorInputForeground: "#3f3a33",
    colorNeutral: "#3f3a33",
    borderRadius: "0.625rem",
    fontFamily: "var(--font-instrument-sans), ui-sans-serif, system-ui, sans-serif",
  },
  options: {
    logoPlacement: "none",
  },
};
