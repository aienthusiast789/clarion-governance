import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        base: "#0B1220",
        surface: "#111A2E",
        elevated: "#16223D",
        "elevated-2": "#1B2947",
        line: "#24314F",
        "line-strong": "#354569",
        ink: "#EDF1F7",
        "ink-dim": "#9AA7C2",
        "ink-faint": "#5C6987",
        signal: "#D9A64B",
        "signal-dim": "#6B5628",
        "signal-bright": "#F0C875",
        safe: "#34D399",
        warn: "#E0793E",
        risk: "#F2495C",
        info: "#5B8DEF",
      },
      fontFamily: {
        mono: ["JetBrains Mono", "ui-monospace", "SFMono-Regular", "monospace"],
        sans: ["Source Sans 3", "ui-sans-serif", "system-ui", "sans-serif"],
        display: ["Public Sans", "ui-sans-serif", "system-ui", "sans-serif"],
      },
      borderRadius: {
        DEFAULT: "6px",
      },
    },
  },
  plugins: [],
};

export default config;
