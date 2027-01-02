import {createRequire} from "node:module";
import {dirname, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import react from "@vitejs/plugin-react";
import {playwright} from "@vitest/browser-playwright";
import {defineConfig} from "vitest/config";

const rootDir = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const pluginPkg = resolve(rootDir, "packages/plugin/package.json");
const webUiPkg = require.resolve("@clusterio/web_ui/package.json", {paths: [pluginPkg]});
const antdDir = dirname(require.resolve("antd/package.json", {paths: [webUiPkg]}));
const antdIconsDir = dirname(require.resolve("@ant-design/icons/package.json", {paths: [pluginPkg]}));
const reactDir = dirname(require.resolve("react/package.json", {paths: [pluginPkg]}));
const reactDomDir = dirname(require.resolve("react-dom/package.json", {paths: [pluginPkg]}));
const webUiStub = resolve(rootDir, "packages/plugin/test/ui/web-ui-stub.jsx");

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "selectors",
          include: ["packages/asset-library/test/browser/**/*.browser.test.js"],
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: [{browser: "chromium"}],
          },
        },
      },
      {
        root: resolve(rootDir, "packages/plugin"),
        define: {
          global: "globalThis",
        },
        plugins: [react()],
        resolve: {
          alias: [
            {find: /^@clusterio\/web_ui$/, replacement: webUiStub},
            {find: /^antd$/, replacement: antdDir},
            {find: /^antd\//, replacement: antdDir + "/"},
            {find: /^@ant-design\/icons$/, replacement: antdIconsDir},
            {find: /^@ant-design\/icons\//, replacement: antdIconsDir + "/"},
            {find: /^react$/, replacement: reactDir},
            {find: /^react\//, replacement: reactDir + "/"},
            {find: /^react-dom$/, replacement: reactDomDir},
            {find: /^react-dom\//, replacement: reactDomDir + "/"},
          ],
          dedupe: ["react", "react-dom"],
        },
        optimizeDeps: {
          include: ["react", "react-dom", "react/jsx-runtime", "react-dom/client", "antd", "@ant-design/icons"],
        },
        test: {
          name: "ui",
          include: ["test/ui/**/*.browser.test.jsx"],
          css: true,
          expect: {
            poll: {timeout: 5000},
          },
          browser: {
            enabled: true,
            headless: true,
            provider: playwright({
              launchOptions: {
                args: [
                  "--disable-background-timer-throttling",
                  "--disable-backgrounding-occluded-windows",
                  "--disable-renderer-backgrounding",
                ],
              },
            }),
            instances: [{browser: "chromium"}],
          },
        },
      },
    ],
  },
});
