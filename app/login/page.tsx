import { LoginForm } from "@/components/login-form";
import { safeCallbackPath } from "@/lib/login/redirect";
import { getI18n } from "@/lib/i18n/server";
import { getCampaignTemplate } from "@/lib/templates/campaign-templates";
import { DemoNotice } from "@/components/demo-notice";
import { isPublicDemoHost } from "@/lib/env";
import { LogoMark } from "@/components/site/logo";
import { siteClass } from "@/components/site/shell";
import Link from "next/link";
import { ArrowUpRightIcon, CaretLeftIcon } from "@/components/site/icons";
import "../site.css";

const GITHUB_URL = "https://github.com/diwenne/openreply";
const SETUP_DOCS_URL = `${GITHUB_URL}/blob/main/docs/setup.md`;

export async function generateMetadata() {
  const { t } = await getI18n();
  return {
    title: t("Login - OpenReply"),
    description: t("Sign in to manage Instagram comment-to-DM campaigns."),
  };
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{
    callbackUrl?: string;
    template?: string;
  }>;
}) {
  const { t } = await getI18n();
  if (await isPublicDemoHost()) {
    return (
      <div className={`${siteClass} auth`}>
        <Link href="/" className="auth-back body-5">
          <CaretLeftIcon /> Back to home
        </Link>
        <div className="auth-card">
          <div>
            <div className="auth-head">
              <h1 className="heading-5">{t("Sign-in is off on this demo")}</h1>
              <p className="body-6">
                {t("This is the public demo — it doesn’t create real accounts or send DMs. To use OpenReply for real, clone it and run your own instance with your own Meta app and domain.")}
              </p>
            </div>
            <a
              href={SETUP_DOCS_URL}
              target="_blank"
              rel="noreferrer"
              className="btn btn-primary button-md"
            >
              {t("Clone it yourself")} <ArrowUpRightIcon />
            </a>
          </div>
        </div>
      </div>
    );
  }

  const params = await searchParams;
  const selectedTemplate = getCampaignTemplate(params.template);
  const templateCallbackUrl = selectedTemplate
    ? `/campaigns/new?template=${selectedTemplate.slug}`
    : null;
  const callbackPath = safeCallbackPath(
    params.callbackUrl ?? templateCallbackUrl
  );

  return (
    <div className={`${siteClass} auth`}>
      <Link href="/" className="auth-back body-5">
        <CaretLeftIcon /> Back to home
      </Link>
      <div style={{ width: "100%", maxWidth: 416 }}>
        <DemoNotice variant="panel" />
        <div className="auth-card">
          <div>
            <div className="auth-head">
              <h1 className="wordmark" style={{ fontSize: 32, lineHeight: "40px" }}>
                <LogoMark className="wordmark-mark" />
                <span>OpenReply</span>
              </h1>
              <p className="body-6">
                {selectedTemplate
                  ? t("Sign in to use the {name} template.", { name: selectedTemplate.title })
                  : t("Sign in to manage your Instagram campaigns and messages.")}
              </p>
            </div>

            {selectedTemplate && (
              <div className="notice body-6">
                <span className="caption-4 muted">{t("Template selected")}</span>
                <p className="body-4">{selectedTemplate.title}</p>
              </div>
            )}

            <LoginForm callbackPath={callbackPath} />
          </div>
        </div>
      </div>
    </div>
  );
}
