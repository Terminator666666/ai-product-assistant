# AI 产品分析助手

面向中文内容运营的商品理解与口播工作台，作为 AI 工程师笔试产品交付。用户输入公开 Amazon 商品链接，获取有来源的资料、购买洞察和可编辑的 150 字以内中文口播，以及开头备选、拍摄分镜、检查和版本导出。

核心路径是链接 → 资料整理 → 分析创作 → 核对并交付。来源与推断必须区分；模型检查不等于事实认证或投放效果认证。失败时保留已有商品资料、草稿和诊断，提供重试与补充资料。

产品名、API、真实任务进度和现有验收语义沿用已有实现。此轮重做范围是前端结构、视觉层级、可访问性和响应式布局。

## Stack

Node.js / Express / SQLite；前端为原生 HTML、CSS、JavaScript ES modules。Playwright 使用本机 Edge 验证。安装包、缓存与构建产物保存在 D 盘。无额外前端框架和远程字体运行依赖。

## Visual preference

用户已选择深色创作工作台，深灰背景，更突出内容预览和编辑。

## Source of truth

业务设计：docs/product/2026-11-27-product-design.md。验证边界：docs/validation/verification.md。
