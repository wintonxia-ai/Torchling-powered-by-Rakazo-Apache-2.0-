import { Button, Input } from "@rakazo/ui-web";
import { Smile } from "lucide-react";
import type { RefObject } from "react";
import { useRef, useState } from "react";
import { useEventListener } from "../../lib/use-event-listener";

const categories = ["笑脸情绪", "手势协作", "办公庆祝", "生活美食与自然", "符号与标识", "常用短语"];
const phrases = ["收到", "好的", "谢谢", "稍后回复", "辛苦了", "马上处理"];
export const emojiGroups = [
  "😀开心_grin 😃大笑_smile 😄开心笑_happy 😁咧嘴笑_beam 😆笑眯眯_laugh 😅汗颜_sweat 😂笑哭_joy 🤣笑倒_rofl 😊微笑_smile 🙂浅笑_slight 🙃倒笑_upside 😉眨眼_wink 😇天使_angel 😍喜欢_love 🥰爱心笑脸_hearts 😘飞吻_kiss 😚亲亲_kissing 😋美味_yum 😜调皮_tongue 🤪搞怪_crazy 🤗拥抱_hug 🤭偷笑_giggle 🫢捂嘴_oops 🤫安静_quiet 🤔思考_think 🫡敬礼_salute 🤐保密_secret 🤨疑问_doubt 😐平静_neutral 😶沉默_silent 😏得意_smirk 😌安心_relief 😎酷_cool 🤓学习_nerd 🧐观察_look 😴困了_sleep 🥱哈欠_yawn 😷口罩_mask 🤒发烧_fever 🥳庆祝_party 🤩惊喜_star 😮惊讶_wow 😱吃惊_scream 🥺拜托_please 😢难过_sad 😭大哭_cry 😤加油_fight 😡生气_angry 🤯震惊_shock 🫠融化_melt 😺猫咪_cat 🙈害羞_shy ❤️爱心_love 💖比心_heart 💯满分_hundred",
  "👍点赞_like 👎不赞同_dislike 🤝握手_handshake ✌️胜利_victory 👌好的_ok 🙏抱拳_thanks 💪加油_strong 👏鼓掌_clap 👋招手_wave 🫶比心_heart 🤞好运_luck 🫰手指爱心_love 👐张开手_open 🙌欢呼_celebrate 🤲托起_palms ✊握拳_fist 👊碰拳_bump 🤛左拳_left 🤜右拳_right 🖐️举手_hand ✋暂停_stop 🤟爱你_love 🤘摇滚_rock 🤙联系_call 👉向右_right 👈向左_left 👆上方_up 👇下方_down ☝️提醒_attention ✍️书写_write 🫱伸手_right 🫲伸手_left 🖖祝福_bless 🤚手背_hand 🫵你_you 👀关注_eyes 👂倾听_listen 🙋我来_raise 🙇感谢_bow 🧑‍💻程序员_coder",
  "🎉庆祝_party 🎊礼花_confetti 🎁礼物_gift 🧧红包_lucky 🎂生日蛋糕_birthday 🌹玫瑰_rose 🏆奖杯_trophy 📌图钉_pin 💡想法_idea 🚀火箭_launch ✅完成_done 🔥火爆_fire 💻电脑_laptop 📱手机_phone 📞电话_call 📣公告_news 📢通知_speaker 📅日程_calendar 🗓️日期_date 📎附件_clip 📁文件夹_folder 📄文档_document 📊图表_chart 📈增长_up 📉下降_down 📝笔记_note 📚书籍_books ✏️铅笔_pencil 🖊️钢笔_pen 💼公文包_work 🔍搜索_search 🔒锁定_lock 🔑钥匙_key ⏳等待_wait ⏰闹钟_alarm 🎯目标_goal 🥇金牌_gold 🥈银牌_silver 🥉铜牌_bronze 💰奖金_money ⚡闪电_fast ⭐星星_star ✨闪耀_sparkle 🎈气球_balloon 🎵音乐_music 📦包裹_box 💬消息_chat 🛠️工具_tools 📮邮箱_mail 🏅奖章_medal",
  "☕咖啡_coffee 🍺啤酒_beer 🍵茶_tea 🌈彩虹_rainbow ☀️太阳_sun 🌙月亮_moon 🧋奶茶_boba 🥛牛奶_milk 🥤饮料_drink 🍻干杯_cheers 🍷红酒_wine 🥂庆祝干杯_toast 🍰蛋糕_cake 🍫巧克力_chocolate 🍬糖果_candy 🍎苹果_apple 🍉西瓜_melon 🍓草莓_berry 🍊橘子_orange 🍋柠檬_lemon 🍇葡萄_grape 🍌香蕉_banana 🍑桃子_peach 🍒樱桃_cherry 🍜面条_noodle 🍚米饭_rice 🥟饺子_dumpling 🥪三明治_sandwich 🍔汉堡_burger 🍕披萨_pizza 🌸樱花_flower 🌻向日葵_sunflower 🌿绿叶_leaf 🍀幸运草_luck 🌳大树_tree ☁️云_cloud 🌧️雨_rain ❄️雪_snow 🐶小狗_dog 🐱小猫_cat 🐼熊猫_panda 🏃跑步_run 🚲自行车_bike 🚗汽车_car 🚄高铁_train ✈️飞机_plane 🏠家_home 🏖️假期_holiday",
  "🟢绿灯_green 🟡黄灯_yellow 🔴红灯_red 🔵蓝色_blue 🟣紫色_purple ⚫黑色_black ⚪白色_white 🟠橙色_orange 🟤棕色_brown ✔️正确_check ☑️已选择_checked ❌错误_cross ⭕圆圈_circle ❗重要_important ❓疑问_question ⚠️注意_warning 🚫禁止_stop 🆗确认_ok 🆕更新_new 🆙向上_up 🆘求助_help 🅿️停车_parking ♻️循环_recycle 🔰入门_beginner ⏸️暂停_pause ▶️播放_play 🔁重复_repeat 🔄刷新_refresh ⬅️向左_left ➡️向右_right ⬆️向上箭头_above ⬇️向下箭头_below ↩️返回_back ↪️转发_forward 🔺重点_triangle 🔹蓝菱形_diamond",
].map((group) =>
  group.split(" ").map((item) => {
    const match = /^([^\p{Script=Han}]+)([^_]+)_(.+)$/u.exec(item);
    if (!match) throw Error("Invalid emoji");
    return { symbol: match[1]!, name: match[2]!, en: match[3]! };
  }),
);
const all = emojiGroups.flat();
const storage = "torchling.emoji.recent.v1";
function recentItems() {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(storage) ?? "[]");
    return Array.isArray(saved)
      ? all
          .filter((x) => saved.includes(x.symbol))
          .sort((a, b) => saved.indexOf(a.symbol) - saved.indexOf(b.symbol))
          .slice(0, 9)
      : [];
  } catch {
    return [];
  }
}
export function RichEmojiPicker({
  input,
  value,
  change,
  disabled,
}: {
  input: RefObject<HTMLTextAreaElement | null>;
  value: string;
  change: (v: string) => void;
  disabled: boolean;
}) {
  const [open, show] = useState(false);
  const [selected, select] = useState(0);
  const [search, set] = useState("");
  const [recent, remember] = useState(recentItems);
  const root = useRef<HTMLDivElement>(null);
  useEventListener(open ? document : null, "pointerdown", (e) => {
    if (e.target instanceof Node && !root.current?.contains(e.target)) show(false);
  });
  useEventListener(open ? document : null, "keydown", (e) => {
    if (e.key === "Escape") {
      show(false);
      input.current?.focus();
    }
  });
  const q = search.trim().toLowerCase();
  const items = q
    ? all.filter((x) => (x.name + x.en + x.symbol).includes(q))
    : (emojiGroups[selected] ?? []);
  function insert(text: string) {
    const field = input.current;
    if (!field || disabled) return;
    const start = field.selectionStart,
      end = field.selectionEnd;
    const next = value.slice(0, start) + text + value.slice(end);
    if (next.length > 8000) return;
    change(next);
    requestAnimationFrame(() => {
      if (field.isConnected) {
        field.focus();
        field.setSelectionRange(start + text.length, start + text.length);
      }
    });
  }
  function grid(group: typeof all) {
    return (
      <div className="grid grid-cols-9 gap-1">
        {group.map((x) => (
          <button
            type="button"
            key={x.symbol}
            title={x.name}
            aria-label={x.name}
            className="flex aspect-square items-center justify-center rounded-lg text-heading2 transition-transform hover:scale-125 hover:bg-accent focus-visible:bg-accent"
            onClick={() => {
              insert(x.symbol);
              const next = [x, ...recent.filter((r) => r.symbol !== x.symbol)].slice(0, 9);
              remember(next);
              try {
                localStorage.setItem(storage, JSON.stringify(next.map((x) => x.symbol)));
              } catch {
                /* Storage may be disabled. */
              }
            }}
          >
            {x.symbol}
          </button>
        ))}
      </div>
    );
  }
  return (
    <div className="relative" ref={root}>
      <Button
        aria-label="表情与快捷回复"
        variant="ghost"
        size="icon-sm"
        type="button"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          show(!open);
          set("");
          select(0);
        }}
      >
        <Smile />
      </Button>
      {open && (
        <div
          role="dialog"
          aria-label="选择表情"
          className="absolute -left-10 bottom-full z-40 mb-2 flex max-h-[65dvh] w-[min(25rem,88vw)] flex-col gap-2 rounded-2xl border bg-popover p-3 text-popover-foreground shadow-xl"
        >
          <Input
            size="sm"
            placeholder="搜索表情，如 赞、开心、rose"
            aria-label="搜索表情"
            value={search}
            onChange={(e) => set(e.target.value)}
          />
          <div className="min-h-0 flex-1 overflow-y-auto">
            {!q && recent.length > 0 && selected === 0 && (
              <>
                <div className="py-1 text-label text-muted-foreground">最近使用</div>
                {grid(recent)}
              </>
            )}
            <div className="py-1 text-label text-muted-foreground">
              {q ? "搜索结果" : categories[selected]}
            </div>
            {!q && selected === emojiGroups.length ? (
              <div className="grid grid-cols-2 gap-2">
                {phrases.map((t) => (
                  <Button
                    key={t}
                    variant="secondary"
                    size="sm"
                    type="button"
                    onClick={() => {
                      insert(t);
                      show(false);
                    }}
                  >
                    {t}
                  </Button>
                ))}
              </div>
            ) : items.length ? (
              grid(items)
            ) : (
              <p className="p-4 text-center text-body-sm">未找到表情</p>
            )}
          </div>
          <div className="grid grid-cols-3 gap-1 border-t pt-2">
            {categories.map((title, index) => (
              <Button
                type="button"
                size="sm"
                variant={!q && selected === index ? "secondary" : "ghost"}
                key={title}
                className="min-w-0 px-1 text-label"
                aria-pressed={!q && selected === index}
                onClick={() => {
                  select(index);
                  set("");
                }}
              >
                {title}
              </Button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
