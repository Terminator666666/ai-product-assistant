const {defineConfig}=require('@playwright/test');
const fs=require('node:fs');
const edge='C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
module.exports=defineConfig({
  testDir:'./e2e',testMatch:'*.spec.js',timeout:30000,workers:1,
  reporter:[['list']],outputDir:'test-results',
  use:{baseURL:'http://127.0.0.1:4178',viewport:{width:1440,height:1000},
    launchOptions:{executablePath:process.env.BROWSER_EXECUTABLE||(fs.existsSync(edge)?edge:undefined)},
    screenshot:'only-on-failure'},
  webServer:{command:'node e2e/server.js',url:'http://127.0.0.1:4178/api/health',reuseExistingServer:false,timeout:15000}
});
