# 组织功能装配

组织能力随系统一起编译和发布。[功能目录](../packages/organization-assembly/catalog.json)集中声明功能开关、路由、侧栏、管理分区、资料库、任务组件与页面操作顺序。业务代码、权限判断与数据库事务由相应模块负责。

```mermaid
flowchart LR
  Catalog["功能目录"] --> Rules["功能开关"]
  Config["组织配置"] --> Rules
  Rules --> API["服务端路由与业务检查"]
  Rules --> Snapshot["组织快照"]
  Profile["品牌和外观"] --> Snapshot
  Account["成员与权限"] --> Snapshot
  Catalog --> Site["页面与操作区"]
  Snapshot --> Site
  Site --> API
```

## 从哪里读代码

| 需求 | 位置 |
| --- | --- |
| 新组织默认值、锁定开关和配置解析 | [catalog.cjs](../packages/organization-assembly/catalog.cjs) 和 [部署后台](../scripts/deployment.mjs) |
| 服务端访问控制 | [路由守卫](../apps/api/src/main.ts)、[功能判断](../apps/api/src/feature-settings.ts)、[组织权限](../apps/api/src/organization-permissions.ts) |
| 前端装配 | [页面与操作区](../apps/web/src/lib/assembly.ts)、[侧栏与管理入口](../apps/web/src/lib/navigation-assembly.ts)、[管理分区](../apps/web/src/lib/admin-sections.ts)、[外观](../apps/web/src/lib/appearance-assembly.ts)、[任务卡片](../apps/web/src/lib/task-assembly.ts) |
| 组织状态 | [快照生成](../apps/api/src/organization-runtime.ts) 与 [浏览器缓存](../apps/web/src/lib/organization-runtime.tsx) |
| 公告及外观 | [原生接口](../apps/api/src/organization-profile.ts)、[公告页](../apps/web/src/app/announcement/page.tsx)、[共用外观编辑器](../apps/web/src/components/appearance-editor.tsx) |

独立运行时读取数据库中的设置，托管组织以部署配置为准。目录中锁定的开关始终采用规定值。新建组织使用二级工作台和简洁卡片，只开启项目模板、网页动效与图片库。已有组织保留原配置。

站点从 `GET /api/organization/runtime` 读取功能、品牌、外观、当前成员及权限。未登录时成员为 `null`。快照支持 ETag。浏览器按组织与会话隔离缓存，切换账号、重新聚焦及配置变化时刷新。成员内容由业务接口按需读取，公告正文不会出现在登录页的快照中。

## 接入一项功能

1. 在 `features` 声明默认值、受控页面和 API。需要在总后台切换的功能，同步更新[组织表单](../scripts/deployment.html)和[向导说明](../scripts/deployment-guides.mjs)。`newOrganization.enabled` 只控制新组织的初始选择。
2. 在对应控制器实现接口，校验当前账号、资源范围、版本号及业务约束。公开读取应明确限定允许的字段。组织共享沿用来源端授权，公开工作区保持只读。
3. 将入口加入 `navigation`、`routeGroups`、`sections` 或 `libraries`。新图标在[图标映射](../apps/web/src/lib/catalog-icons.ts)登记。增加顶层路径时同步检查部署端与站点的组织路径保留字。
4. 页面上需要集中排序的一组操作用 [Region](../apps/web/src/components/region.tsx) 渲染。传入稳定的操作 ID 和 React 节点，`regions` 中列出的 ID 按目录顺序排列，动态项按页面提供顺序追加。业务组件保留表单草稿、选区、上传和拖拽状态。
5. 新任务组件在 `taskComponents` 定义名称、简洁模式、模板可用性和渲染方式。同步实现编辑器和后端校验，测试关闭后重新开启、模式切换后的卡片编辑、移除和恢复。

## 触屏手机

手机和桌面共享路由、数据请求、权限检查和组织配置。手机有独立的导航、周日程和触屏控件，代码在 [components/phone](../apps/web/src/components/phone)，样式在 [phone.css](../apps/web/src/app/phone.css)。

- [usePhone](../apps/web/src/lib/phone.ts) 检查主指针是否为粗指针，并匹配宽度不超过 600 像素的屏幕，或高不超过 500、宽不超过 960 像素的横屏。鼠标窗口缩窄仍保留原布局。公开项目和独立文档编辑器沿用各自的外壳。
- 在目录的导航项上填写 `phoneTab` 短标题即可申请底部位置。`phoneItems` 从已筛选、已排序的可见导航中取前四个带短标题的入口，其余自动放入“更多”。新增功能只需注册一次导航。服务端仍须对请求鉴权。
- 首页的 `phoneShortcuts` 通常取“更多”中的前四项。当应用数不超过两项时，标记为 `phoneExpand: "libraries"` 的入口会展开为可用的资料库分类。快捷入口、资料库页面和分类导航共用 `visibleLibraries`，保留目录顺序和组织开关。“更多”仍保留资料库总入口。
- `phone.home` 管理首页的日程和快捷入口，`phone.more` 管理账号、应用和退出。二者都通过 `Region` 装配。活动和项目工具保留原装配顺序，前两项常驻，其余可展开。
- 共享组件通过 `PhoneShell` 判断是否启用触屏控件，样式限定在 `.app-shell[data-phone]` 下。保留筛选表单和弹窗的原状态、关闭回调和键盘操作。拖动关闭只在手柄上生效。
- [触屏浏览器回归](../scripts/phone-smoke.mjs) 随部署冒烟测试运行，检查周历滑动、底部菜单、工作台筛选、活动操作和横竖屏切换。

## 管理页面和外观

- `organizationHome` 声明组织管理卡片。导航装配根据角色、权限、功能开关和 `requires` 指定的成员能力筛选入口。个人外观的入口和编辑页都使用 `personalSettings` 判断是否开放。
- `sections` 声明管理分区。分区入口和 [管理页面布局](../apps/web/src/app/admin/layout.tsx) 共用可用性判断，详情页继承所属分区的限制。配置 `accountShortcut` 后，账号设置页也会显示该分区的快捷入口。接口仍独立校验访问权限。
- 组织外观和个人外观共用 `appearance.actions` 和 `appearance.sections`。外观装配层处理已保存的样式、权限、版本及写入范围。编辑器管理草稿、预览、选项卡和提交反馈。

## 扩展外观

- [styles.cjs](../packages/organization-assembly/styles.cjs) 定义整套设计的颜色、字体栈、字重、字距、圆角、边框和阴影。新增风格采用稳定 ID，字体优先使用设备已有字体。经典布局沿用原界面几何样式。[palettes.cjs](../packages/organization-assembly/palettes.cjs) 保留经典配色和颜色设置的分组。
- [theme.cjs](../packages/organization-assembly/theme.cjs) 根据预设和覆盖值生成语义颜色，针对卡片、侧栏、按钮和状态分别调整前景对比度。新组件优先复用 `.panel`、`.btn` 等基础样式。定制组件使用成对变量，例如 `--org-card` 和 `--org-cardText`，以及 `--design-cardRadius`、`--design-controlRadius` 等设计变量。
- `taskStates` 按预设色组的顺序列出任务状态、工作流别名、标签及颜色键。新组件通过 `taskState(task)` 读取任务状态，或用 `taskStatus(value)` 解析原始值。在父元素上设置 `data-task-state`，值取 `todo`、`in_progress`、`done` 或 `not_needed`。
- [task-states.css](../apps/web/src/app/task-states.css) 集中映射颜色。实心圆点用 `--task-color` 搭配 `--task-on`，面板上的状态标题用 `--task-title`，标签用 `--task-tint` 搭配 `--task-ink`，同一底色上的长正文使用 `--task-body`。只保存四个原始任务色，前景和底色由主题引擎计算。
- 保存后的配色直接使用当前模板和手工设置。运行 `node scripts/check-architecture.mjs` 检查状态映射，运行 `node scripts/task-ui-regressions.mjs` 检查任务组件交互。
- [ThemeProvider](../apps/web/src/lib/organization-theme.tsx) 依次优先使用当前页面预览、个人外观、组织默认外观。登录前或组织关闭个人外观时，快照中 `personal_appearance` 为 `null`。启用后只有当前账号可以读取自己的设置，`style` 为 `null` 表示跟随组织。
- 组织和个人外观共用编辑器与颜色校验。管理员通过 `PATCH /api/organization/appearance` 设置默认外观和 `allow_personal`。成员通过 `PATCH /api/me/appearance` 保存自己的外观，服务端从会话取得账号。两个接口独立检查 `expected_version`，并发冲突返回 409。成员提交 `follow_organization: true` 和当前版本可以清除覆盖值。总后台关闭网页动效后，两处编辑器都隐藏动效选项，接口拒绝指定档位。

## 交互动效

组织站点在 [motion.css](../apps/web/src/app/motion.css) 统一定义时间和曲线。[ThemeProvider](../apps/web/src/lib/organization-theme.tsx) 等待组织配置就绪，合并总后台的功能开关、组织设置和本地预览。[useOrganizationMotion](../apps/web/src/lib/motion.ts) 同步根节点的有效档位，并在档位、输入方式或设备偏好切换时中断相关动画。总后台独立运行，使用 [deployment.css](../scripts/deployment.css) 中的同类节奏。

| 档位 | 组件行为 |
| --- | --- |
| 关闭 `off` | 立即切换。总后台关闭功能时强制生效。 |
| 轻量 `subtle` | 按钮、表单和任务状态只做颜色过渡。 |
| 标准 `standard` | 增加按压、菜单、弹窗、折叠区和标签页过渡。 |
| 丰富 `full` | 默认档，增加页面和面板进入、卡片悬停与列表重排。 |

- 使用原生 `button`、`input`、`select`、`details`、`dialog` 和共享的 `.btn`、`.panel`、`Overlay` 即可沿用交互反馈。符合相应语义的菜单、提示和选项列表也会自动应用过渡，无需组件自行注册动画。通知插件生成的配置和绑定控件复用界面组件，插件文件无需添加动效字段。总后台自身独立使用部署样式。
- 页面和集合入场使用 `data-motion-entry`。将标记放在稳定的容器上，后台刷新和输入时保持节点不变。
- 分步操作用 `useStepMotion(步骤序号)`，把返回的 ref 交给变化的内容区。标题栏、操作按钮和焦点保持稳定。标签组使用 `useTabMotion`，在用户切换前调用 `capture()`。
- 列表重排使用 `useLayoutMotion`，调用 `capture()` 后更新排序或分组。跨分组移动的条目使用稳定的 `data-motion-key`。拖拽跟随指针时直接更新位置。
- 弹层用 `useMotionSurface` 或 `useRetainedSurface`。关闭时立即解除模态、恢复焦点并禁止退出中的内容接收操作。键盘和关闭动效时直接完成，设备要求减少动态效果时只保留短淡入淡出。

[浏览器回归](../scripts/motion-smoke.mjs) 随部署冒烟测试运行，覆盖连续翻月、换步、标签切换、窄屏导航和动效降级。[外观回归](../scripts/appearance-smoke.mjs) 验证四档切换、基础组件、任务色、留言与 AI 工作区。

## 任务预设与学期规则

- [任务预设目录](../apps/api/src/task-catalog.ts)里的 `key` 会写入任务和项目模板。调整显示顺序、名称或分组时保持标识不变。选择器通过 `availableTaskPresets` 取得可选项，读取已保存的任务时通过 `taskPreset` 按标识查找。预设退出选择器时可以保留原有组件定义，避免改变已保存任务的输入方式。
- [学期计算](../packages/organization-assembly/semesters.cjs)供前后端共同使用。以北京时间计算，二月至七月为春季学期，一月计入上一年的秋季学期。
- [部门调整](../apps/api/src/semester-structure.ts)默认从当前学期起生效，直到遇到下一份已保存的学期配置。改名时，在同一事务中同步范围内的任职和项目关联。单独调整历史学期只影响所选学期。
- 所选学期有人任职时，须先调整任职，再撤销相应部门或职务。未来学期已有任职仍可继承改名。若本次调整会使未来任职失效，则从首个冲突学期起保留原配置。回归用例见[学期任职](../scripts/semester-roster-e2e.mjs)和[部门设置](../scripts/admin-settings-e2e.mjs)。

## 当前开发版数据边界

- 总后台注册表和组织数据库均从空库创建。[组织结构定义](../apps/api/src/schema.ts)是内嵌数据库和 PostgreSQL 共用的基线，由[初始化事务](../apps/api/src/db.ts)校验版本。结构重置前的数据不能直接挂载。
- 新组织的项目模板库为空。通过[组织模板服务](../apps/api/src/organization-templates.ts)创建、导入、编辑和使用模板。新建活动可单独选择任务组合。
- 工作台层级与卡片模式仍由总后台配置。通知渠道由总后台维护，组织选用，账号单独绑定。
- [功能配置](../apps/api/src/feature-settings.ts)只读取总后台下发的组织设置。独立运行时从同一功能目录生成默认配置，使用三级工作台，默认完整卡片。上传限额来自组织设置，组织内的并发配额检查使用事务锁。
- [渠道库](../scripts/deployment-channels.mjs)统一维护内置渠道和通知扩展。[成员绑定和投递](../apps/api/src/notification-channels.ts)统一分发到对应渠道。共享服务号回调进入网关，订阅通知回调进入选用它的组织。
- 新附件在创建事务内归入任务，调用方需要相应的任务写权限。对已有文件重新关联或上传新版本时继续校验文件编辑权。已指定审核人的待审任务限制其他成员改派或清空审核人，管理员保留处理权。

## 本地检查

在仓库根目录运行以下命令。

```sh
npm run check:architecture
npm test
npm run test --workspace @org-os/web
npm run test:e2e
```

[结构检查](../scripts/check-architecture.mjs)检查生产代码的本地静态导入环、页面装配位置及静态操作标识、功能引用、重复标识、组件归属和主题变量。按运行时数据生成的操作项仍需通过交互测试验证。涉及组织配置、迁移或页面变化时，重新构建后再运行 `node scripts/ubuntu-deployment-smoke.mjs` 和 `node scripts/deployment-e2e.mjs`。设置 `DEPLOYMENT_PLAYWRIGHT_MODULE` 与 `DEPLOYMENT_BROWSER_PATH` 可附加浏览器交互检查。
