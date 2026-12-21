import { SectionHeading } from "@rakazo/ui-web";
export function Forbidden() {
  return (
    <section className="grid h-full w-full place-items-center" role="alert">
      <div className="space-y-3 rounded-xl border bg-card p-6">
        <SectionHeading>当前账号无权打开管理页面</SectionHeading>
        <p>请检查登录账号和所在空间，或联系企业管理员申请权限。</p>
        <a className="text-link underline" href="/w/messages">
          返回消息
        </a>
        <details>
          <summary>访问详情</summary>403
        </details>
      </div>
    </section>
  );
}
