export default { testDir: "tests", fullyParallel: true, workers: 4, reporter: "line", timeout: 30_000, expect: { timeout: 5000 },
  use: { baseURL: "http://localhost:5192", viewport: { width: 1200, height: 800 } }, webServer: { command: "npm run preview", port: 5192, reuseExistingServer: true } };
