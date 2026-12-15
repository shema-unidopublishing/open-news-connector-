declare module "virtual:publisher-config" {
  const config: import("./config.js").PublisherConfig;
  export default config;
}
declare module "virtual:source-catalog" {
  const catalog: {
    entries: Array<{ id: string; kind: string; name: string; license: string; licenseUrl: string; termsUrl: string; conditions: string[]; limits: string; checked: string }>;
    configs: Record<string, import("./config.js").PublisherConfig>;
  };
  export default catalog;
}
