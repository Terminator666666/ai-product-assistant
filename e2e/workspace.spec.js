const {test,expect}=require('@playwright/test');

async function create(page,asin='B0CXT9RSGQ'){
 const history=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/tasks');
 await page.goto('/');
 await history;
 await page.locator('#product-url').fill('https://www.amazon.com/dp/'+asin);
 await page.getByRole('button',{name:'开始分析'}).click();
}

test('source-backed result, editing, alternatives, versions, export and refresh',async({page})=>{
 const pageErrors=[];page.on('pageerror',error=>pageErrors.push(error.message));
 await create(page);
 await expect(page.locator('#result-title')).toHaveText('Foldable Camping Chair');
 await expect(page.locator('#editor-title')).toBeVisible();
 await page.locator('summary').filter({hasText:'来源证据'}).click();
 await expect(page.locator('details[open] p').filter({hasText:/^Foldable sun shade$/})).toBeVisible();
 await page.getByRole('button',{name:'编辑',exact:true}).click();
 await page.locator('#script-text').fill('露营想找个座位？这把椅子承重999kg。');
 await expect(page.getByText('已修改，待重新检查',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'复检并保存'}).click();
 await expect(page.locator('#screen').getByText('已保存版本，请查看检查详情。')).toBeVisible();
 await page.locator('summary').filter({hasText:'开头角度'}).click();
 await page.locator('.entry-list > li').filter({has:page.locator('strong',{hasText:'随手收纳'})}).getByRole('button',{name:'使用这个开头'}).click();
 await expect(page.locator('#screen').getByText('已保存版本，通过检查。')).toBeVisible();
 await expect(page.locator('.script')).toContainText('水杯总没地方放？');
 await page.getByRole('button',{name:'编辑',exact:true}).click();
 await page.locator('#script-text').fill('椅'.repeat(151));
 await expect(page.getByRole('button',{name:'复检并保存'})).toBeDisabled();
 await page.getByRole('button',{name:'取消编辑'}).click();
 await page.locator('summary').filter({hasText:'版本记录'}).click();
 await page.getByRole('button',{name:'恢复并复检'}).last().click();
 await expect(page.locator('.script')).toContainText('户外看球总被太阳晒？');
 await page.locator('summary').filter({hasText:/^导出$/}).click();
 const download=page.waitForEvent('download');
 await page.getByRole('link',{name:'JSON',exact:true}).click();
 const file=await download;
 expect(file.suggestedFilename()).toMatch(/\.json$/);
 const tasks=await (await page.request.get('/api/tasks')).json();
 const id=tasks.tasks[0].id;
 await page.reload();await expect(page.locator('#result-title')).toBeVisible();
 const other=await page.context().browser().newContext();
 expect((await other.request.get('http://127.0.0.1:4178/api/tasks/'+id)).status()).toBe(404);await other.close();
 await page.screenshot({path:'artifacts/workspace-desktop.png',fullPage:true});
 expect(pageErrors).toEqual([]);
});

test('current creative decision follows the complete script and invalidates after a manual rewrite',async({page})=>{
 await create(page);await expect(page.locator('#result-title')).toBeVisible();
 const decision=page.locator('.creative-decision');
 await expect(decision).toContainText('当前表达角度');await expect(decision).toContainText('看球休息');
 await page.locator('summary').filter({hasText:'开头角度'}).click();
 await page.locator('.entry-list > li').filter({has:page.locator('strong',{hasText:'随手收纳'})}).getByRole('button',{name:'使用这个开头'}).click();
 await expect(page.locator('.creative-decision')).toContainText('随手收纳');
 await page.getByRole('button',{name:'编辑',exact:true}).click();
 await page.locator('#script-text').fill('露营想找个座位？这把椅子能折叠。视频建议把杯架拍清楚。');
 await expect(page.locator('.creative-decision')).toBeHidden();
 await page.getByRole('button',{name:'复检并保存'}).click();
 await expect(page.locator('.creative-decision')).toContainText('这份稿件没有对应的角度说明，请结合正文重新判断。');
 await expect(page.locator('.creative-decision')).not.toContainText('随手收纳');
 await page.locator('summary').filter({hasText:'检查详情'}).click();
 await expect(page.getByText('待修改 · 口播未混入明确拍摄指令',{exact:true})).toBeVisible();
 const data=await (await page.request.get('/api/tasks')).json();
 const id=data.tasks[0].id;
 const exported=await (await page.request.get(`/api/tasks/${id}/export?format=markdown`)).text();
 expect(exported).toContain('请结合正文重新判断');expect(exported).not.toContain('当前角度 · 随手收纳');
});

test('legacy checks can be refreshed without changing the script or calling the model again',async({page})=>{
 let legacy=true;
 await page.route('**/api/tasks/*',async route=>{
  if(!legacy||route.request().method()!=='GET'||!/^\/api\/tasks\/[a-f0-9-]+$/.test(new URL(route.request().url()).pathname))return route.continue();
  const response=await route.fetch();const data=await response.json();
  for(const q of [data.task?.result?.qualityCheck,...(data.task?.versions||[]).map(v=>v.qualityCheck)]){
   if(q){q.hardChecks=q.hardChecks.filter(c=>c.id!=='narration');delete q.ruleVersion;}
  }
  await route.fulfill({response,json:data});
 });
 await create(page);await expect(page.locator('#result-title')).toBeVisible();
 await expect(page.getByText('旧规则检查，请复检',{exact:true})).toBeVisible();
 const data=await (await page.request.get('/api/tasks')).json();const id=data.tasks[0].id;
 const before=(await (await page.request.get('/api/tasks/'+id)).json()).task;
 legacy=false;
 await page.getByRole('button',{name:'复检当前稿',exact:true}).click();
 await expect(page.getByText('已通过检查',{exact:true})).toBeVisible();
 const after=(await (await page.request.get('/api/tasks/'+id)).json()).task;
 expect(after.result.videoScript).toBe(before.result.videoScript);
 expect(after.diagnostics.totalModelCalls).toBe(before.diagnostics.totalModelCalls);
 expect(after.versions.length).toBe(before.versions.length+1);
});

test('failed collection has an actionable retry path',async({page})=>{
 await create(page,'B0RETRY001');
 await expect(page.getByRole('button',{name:'重试',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'重试',exact:true}).click();
 await expect(page.locator('#result-title')).toBeVisible();
});

test('mobile workspace stays within viewport and task drawer can be dismissed',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await create(page);await expect(page.locator('#result-title')).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.getByRole('button',{name:'打开任务菜单'}).click();
 await expect(page.locator('#sidebar')).toHaveClass(/is-open/);
 await page.keyboard.press('Escape');await expect(page.locator('#sidebar')).not.toHaveClass(/is-open/);
 await page.screenshot({path:'artifacts/workspace-mobile.png',fullPage:true});
});

test('image/text differences are visible and edited disputed copy does not pass',async({page})=>{
 await create(page,'B0CONFL001');await expect(page.locator('#result-title')).toBeVisible();
 await expect(page.getByText(/模型提示的图文差异/)).toBeVisible();
 await page.getByRole('button',{name:'编辑',exact:true}).click();
 await page.locator('#script-text').fill('露营想找个座位？这把红色椅子可以折叠。');
 await page.getByRole('button',{name:'复检并保存'}).click();
 await expect(page.locator('#screen').getByText('已保存版本，请查看检查详情。')).toBeVisible();
 await page.locator('summary').filter({hasText:'检查详情'}).click();
 await expect(page.getByText('文案包含图文差异中尚未确认的颜色。')).toBeVisible();
 await page.getByRole('button',{name:'编辑',exact:true}).click();
 await page.locator('#script-text').fill('露营想找个座位？这把绿色椅子可以折叠。');
 await page.getByRole('button',{name:'复检并保存'}).click();
 await expect(page.locator('#screen').getByText('已保存版本，请查看检查详情。')).toBeVisible();
});

test('failed generation preserves editable drafts and honest diagnostics across reload',async({page})=>{
 await create(page,'B0DRAFT001');
 await expect(page.locator('#draft-title')).toHaveText('待修改草稿');
 await expect(page.locator('#screen')).not.toContainText('fixture private transport details');
 expect(await page.locator('.task-summary').evaluate(node=>[...node.childNodes].some(child=>child.nodeType===Node.TEXT_NODE&&child.textContent.trim()==='null'))).toBe(false);
 await expect(page.getByText('文字检查已通过，可重试完成商品分析。',{exact:true})).toBeVisible();
 await expect(page.getByText(/按每秒 5 字估算/).first()).toBeVisible();
 await page.getByText('任务详情',{exact:true}).click();
 await expect(page.getByText(/已报告用量（1 \/ 2 次请求）/)).toBeVisible();
 await expect(page.getByText(/输入 100 token，输出 25 token/)).toBeVisible();
 await expect(page.getByText('调用 1 · 首次生成 · 文字 · 失败',{exact:true})).toBeVisible();
 await expect(page.getByText('调用 2 · 内容修复 · 文字 · 失败',{exact:true})).toBeVisible();
 await expect(page.getByText(/MODEL_UNAVAILABLE/).first()).toBeVisible();
 await page.getByRole('button',{name:'编辑草稿',exact:true}).click();
 await page.locator('#draft-text').fill('椅'.repeat(151));
 await expect(page.getByRole('button',{name:'复检并保存草稿'})).toBeDisabled();
 await page.locator('#draft-text').fill('露营想找个座位？这把椅子承重999kg。');
 await page.getByRole('button',{name:'复检并保存草稿'}).click();
 await expect(page.getByText('草稿已保存，请按下面的问题修改。',{exact:true})).toBeVisible();
 await page.locator('summary').filter({hasText:'检查详情'}).click();
 await expect(page.getByText('待核实：999kg',{exact:true})).toBeVisible();
 const download=page.waitForEvent('download');
 await page.getByRole('link',{name:'导出草稿（Markdown）'}).click();
 expect((await download).suggestedFilename()).toMatch(/draft.*\.md$/);
 await page.reload();await expect(page.locator('#draft-title')).toBeVisible();
 await expect(page.getByRole('button',{name:'重试',exact:true})).toBeVisible();
 const data=await (await page.request.get('/api/tasks')).json();
 const task=(await (await page.request.get('/api/tasks/'+data.tasks[0].id)).json()).task;
 expect(task.status).toBe('failed');expect(task.result).toBeNull();expect(task.diagnostics.totalModelCalls).toBe(2);
});

test('task retry limit is actionable and preserves the draft',async({page})=>{
 await create(page,'B0DRAFT001');
 await expect(page.locator('#draft-title')).toBeVisible();
 await page.getByRole('button',{name:'重试',exact:true}).click();
 await expect(page.locator('#draft-title')).toBeVisible();
 await expect(page.getByRole('button',{name:'重试',exact:true})).toBeDisabled();
 await expect(page.getByText('已达到此任务的尝试上限，已有资料和草稿仍保留。',{exact:true})).toBeVisible();
 await expect(page.getByRole('link',{name:'导出草稿（Markdown）'})).toBeVisible();
});

test('optional imported reviews show scoped evidence and do not bleed into the next task',async({page})=>{
 const history=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/tasks');
 await page.goto('/');await history;
 await page.locator('#product-url').fill('https://www.amazon.com/dp/B0CXT9RSGQ');
 await page.locator('#reviews-panel > summary').click();
 await page.locator('#reviews-json').fill('{bad json');
 await page.getByRole('button',{name:'开始分析'}).click();
 await expect(page.locator('#reviews-error')).toContainText('JSON 格式有误');
 const reviews={asin:'B0CXT9RSGQ',items:[{text:'合成浏览器测试材料：收纳时仍需要确认车内空间。',rating:3,date:'2026-11-01',sourceUrl:'https://www.amazon.com/gp/customer-reviews/RTEST'},{text:'合成浏览器测试材料：杯架摆放物品比较方便。'}]};
 await page.locator('#reviews-file').setInputFiles({name:'reviews.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(reviews))});
 await expect(page.locator('#reviews-json')).toHaveValue(JSON.stringify(reviews));
 await page.getByRole('button',{name:'开始分析'}).click();
 await expect(page.locator('#editor-title')).toBeVisible();
 await page.getByText('图片与评论',{exact:true}).click();
 await expect(page.getByText('2 条',{exact:true})).toBeVisible();
 await expect(page.getByText('1 条有评分，1 条缺失',{exact:true})).toBeVisible();
 await page.getByText('使用顾虑 · 收纳空间顾虑（1 条）',{exact:true}).click();
 await expect(page.locator('blockquote').filter({hasText:reviews.items[0].text})).toBeVisible();
 const tasks=(await (await page.request.get('/api/tasks')).json()).tasks;
 const task=(await (await page.request.get('/api/tasks/'+tasks[0].id)).json()).task;
 expect(task.result.reviewAnalysis.themes[0].quotes[0].text).toBe(reviews.items[0].text);
 const exported=await page.request.get('/api/tasks/'+task.id+'/export?format=markdown');
 expect(await exported.text()).toContain(reviews.items[0].text);
 await page.getByRole('button',{name:'新建分析'}).click();
 await page.locator('#product-url').fill('https://www.amazon.com/dp/B0CXT9RSGQ');
 await page.getByRole('button',{name:'开始分析'}).click();
 await expect(page.locator('#editor-title')).toBeVisible();
 const latest=(await (await page.request.get('/api/tasks')).json()).tasks[0];
 const fresh=(await (await page.request.get('/api/tasks/'+latest.id)).json()).task;
 expect(fresh.rawProduct.reviews).toEqual([]);
 expect(fresh.result.reviewAnalysis.status).toBe('not_provided');
});

test('inspection tabs support keyboard navigation and preserve unsaved copy',async({page})=>{
 await create(page);await expect(page.locator('#editor-title')).toBeVisible();
 const productTab=page.getByRole('tab',{name:'商品资料',exact:true});
 const insightsTab=page.getByRole('tab',{name:'商品分析',exact:true});
 await expect(productTab).toHaveAttribute('aria-selected','true');
 await page.getByRole('button',{name:'编辑',exact:true}).click();
 const draft='先保留这段未保存的稿件，再核对商品卖点。';
 await page.locator('#script-text').fill(draft);
 await productTab.focus();await page.keyboard.press('ArrowRight');
 await expect(insightsTab).toBeFocused();await expect(insightsTab).toHaveAttribute('aria-selected','true');
 await expect(page.locator('#insights-title')).toBeVisible();
 await expect(page.locator('#product-title')).toBeHidden();
 await expect(page.locator('#script-text')).toHaveValue(draft);
 await page.keyboard.press('Home');await expect(productTab).toBeFocused();
 await expect(page.locator('#product-title')).toBeVisible();
 await page.getByRole('button',{name:'取消编辑'}).click();
});

test('new workspace is usable at mobile, tablet and desktop widths',async({page})=>{
 await page.goto('/');
 for(const width of [390,768,1024,1440]){
  await page.setViewportSize({width,height:900});
  await expect(page.locator('#product-url')).toBeVisible();
  await expect(page.getByRole('button',{name:'开始分析'})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 }
 await page.setViewportSize({width:390,height:844});
 await page.getByRole('button',{name:'打开任务菜单'}).click();
 await expect(page.locator('#new-task')).toBeFocused();
 await page.keyboard.press('Shift+Tab');await expect(page.locator('#dismiss-menu')).toBeFocused();
 await page.keyboard.press('Shift+Tab');await expect(page.locator('#refresh-history')).toBeFocused();
 await page.keyboard.press('Tab');await expect(page.locator('#dismiss-menu')).toBeFocused();
 await page.getByRole('button',{name:'关闭任务菜单',exact:true}).first().click();
 await expect(page.locator('#sidebar')).not.toHaveClass(/is-open/);
 await expect(page.getByRole('button',{name:'打开任务菜单'})).toBeFocused();
});
