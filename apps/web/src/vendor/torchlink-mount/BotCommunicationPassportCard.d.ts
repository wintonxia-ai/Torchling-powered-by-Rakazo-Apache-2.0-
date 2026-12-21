import { type DataAdapter } from '@torchlink/core-sdk';
import { type ResolvedTheme } from './theme-utils';
export type TorchLinkDataAdapter = DataAdapter;
export interface BotCommunicationPassportCardProps {
    /** 炬灵宿主 Bot CUID（externalBotId）或 TorchLink 侧的 Bot 标识（bot.id / bot.internalId） */
    botId: string;
    /** 由宿主注入的数据适配器 */
    adapter: TorchLinkDataAdapter;
    /** 是否有权编辑对外电子名片与邮件签名档（仅 true 时展示单一编辑入口） */
    canEdit?: boolean;
    /** 可选：点击打开该 Bot 对应的 /w/mail 邮箱视图 */
    onOpenMail?: (mailboxAddress: string) => void;
    /** 可选显式传入主题；缺省时被动跟随宿主 document.documentElement.dataset.theme */
    theme?: ResolvedTheme;
    className?: string;
}
/**
 * 专为炬灵 Bot 详情弹窗第 7 项「协作名片 → 对外通信护照」槽位设计的紧凑护照卡：
 * - 展示独立邮箱开通状态、生命周期同步态、X.509 加密证书状态/指纹、电子真名片与签名档实时预览、
 *   对外核验页链接与交接记录摘要；
 * - 仅对 `canEdit` 有权者展示单一「编辑对外名片与签名档」入口，点击弹出可复用 BusinessCardStudioDialog，
 *   保存后原地刷新并返回宿主 Bot 详情，不增第 9 项、不破坏弹窗层级。
 */
export declare function BotCommunicationPassportCard({ botId, adapter, canEdit, onOpenMail, theme: controlledTheme, className, }: BotCommunicationPassportCardProps): import("react").JSX.Element;
