import { type AppRouteId, type DataAdapter, type ReadOnlyDeadline } from '@torchlink/core-sdk';
import { type ResolvedTheme } from './theme-utils';
export type TorchlingHostMode = 'standalone' | 'torchling-embedded';
export interface TorchlingMountProps {
    /** 由炬灵宿主注入的数据适配器；缺省时自动按 apiBaseUrl 创建 HttpDataAdapter */
    adapter?: DataAdapter;
    /** 嵌入态默认指向同源代理 /api/v1/torchlink（未显式传入 adapter 时生效） */
    apiBaseUrl?: string;
    /** 挂载模式：standalone（默认兼容）或 torchling-embedded（收敛为 /w/mail，零重叠组件） */
    hostMode?: TorchlingHostMode;
    /** 由炬灵主导航控制当前显示的应用（嵌入模式默认 mail） */
    activeApp?: AppRouteId;
    /** 回调通知炬灵宿主切换导航 */
    onNavigateApp?: (app: AppRouteId) => void;
    /** 嵌入模式下触发 Bot 管理/旧路径时，回跳炬灵组织管理 */
    onNavigateToHostOrgBot?: (botId?: string) => void;
    /** 由炬灵任务系统注入的只读截止标尺（绝不可在日历中被修改） */
    readOnlyDeadlines?: ReadOnlyDeadline[];
    /** 外部只读任务源断连时展示轻标提醒 */
    milestoneSourceDisconnected?: boolean;
    /** 可选由炬灵顶栏传入的全局搜索词 */
    globalSearch?: string;
    onGlobalSearchChange?: (q: string) => void;
    /** 可选显式传入宿主主题；缺省时自动被动跟随宿主 document.documentElement.dataset.theme */
    theme?: ResolvedTheme;
}
/**
 * 嵌入炬灵工作台的预构建挂载壳（V2.5 阶段 1 就绪版）：
 * - 严格作用域化于 `.torchlink-mount-root`，零全局 `:root` 或通配符污染；
 * - 绝不覆盖宿主 `document.documentElement.dataset.theme`，自动被动继承宿主方案 A Tokens；
 * - 当 `hostMode === 'torchling-embedded'` 时：
 *   - 彻底隐藏独立的「我的 Bot」建审名录与新建/审批/停用表单，收到旧路径自动回跳 `onNavigateToHostOrgBot`；
 *   - 收敛为 `/w/mail` 清爽工作区（邮件收发 + 外部联系人 + 品牌邮件模板工作室 + 对外核验/交接只读台账），
 *     不绘制第二套顶栏或 68px 导轨；
 *   - ComposeDialog 置于带 `data-theme={resolvedTheme}` 的 `.torchlink-mount-root` 内确保受控 `theme` 生效。
 */
export declare function TorchlingMount({ adapter: injectedAdapter, apiBaseUrl, hostMode, activeApp, onNavigateApp, onNavigateToHostOrgBot, readOnlyDeadlines, milestoneSourceDisconnected, globalSearch: controlledSearch, onGlobalSearchChange, theme: controlledTheme, }: TorchlingMountProps): import("react").JSX.Element;
