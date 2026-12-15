import type { NextConfig } from "next";

const development = process.env.NODE_ENV === "development";

const nextConfig: NextConfig = {
  async headers(){
    return [{source:'/brand/:file*',headers:[{key:'Cache-Control',value:'public, max-age=86400'}]}];
  },
  // Next adds its generated route validators to the active TypeScript config.
  distDir: development ? ".next-dev" : ".next",
  typescript: { tsconfigPath: development ? "tsconfig.dev.json" : "tsconfig.json" },
};

export default nextConfig;
