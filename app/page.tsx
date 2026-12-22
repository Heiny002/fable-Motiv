import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import WaitlistForm from "@/components/WaitlistForm";
import { getCurrentUser } from "@/lib/auth";

const archivo = localFont({
  src: "./fonts/archivo.woff2",
  weight: "100 900",
  declarations: [{ prop: "font-stretch", value: "62% 125%" }],
  display: "swap",
});

const TITLE = "Motiv.ai — An AI coach that holds you to your goals";
const DESCRIPTION =
  "Motiv turns a goal into a plan, helps you pick each day's tasks, and checks in to see they got done. Join the waitlist for the beta or V1.";

export const metadata: Metadata = {
  metadataBase: new URL("https://fable-motiv.vercel.app"),
  title: TITLE,
  description: DESCRIPTION,
  openGraph: { title: TITLE, description: DESCRIPTION, url: "/", siteName: "Motiv.ai", type: "website", images: [{ url: "/landing/og.png", width: 1200, height: 630 }] },
  twitter: { card: "summary_large_image" },
};

// Unlike the app itself, a public page should let people pinch to zoom.
export const viewport: Viewport = { maximumScale: 5 };

const FEATURES = [
  {
    img: "plan",
    alt: "A half marathon goal in Motiv, with a progress bar and a checklist of dated milestones and tasks",
    title: "A plan you agree on",
    body: "Your coach asks a few questions, then drafts milestones and tasks with dates. You change what doesn't fit.",
  },
  {
    img: "today",
    alt: "The Today screen in Motiv, showing three of five tasks done and a 12-day win streak",
    title: "A short list for each day",
    body: "Plan tomorrow the night before, ideally five tasks or fewer. Finish the list to win the day and keep your streak going.",
  },
  {
    img: "styles",
    alt: "Choosing a coach in Motiv, with four styles from Gentle Encourager to Drill Sergeant",
    title: "A coach with your kind of push",
    body: "Pick from four styles, from Gentle Encourager to Drill Sergeant. Type to your coach or talk out loud.",
  },
];

function Phone({ img, alt, className = "", priority = false }: { img: string; alt: string; className?: string; priority?: boolean }) {
  return (
    <div className={`rounded-[2.6rem] bg-slate-950 p-2.5 shadow-2xl shadow-brand-950/30 ring-1 ring-white/15 ${className}`}>
      <div className="overflow-hidden rounded-[2.05rem] bg-white pt-3">
        <Image src={`/landing/${img}.webp`} alt={alt} width={780} height={1560} unoptimized priority={priority} className="block h-auto w-full" />
      </div>
    </div>
  );
}

export default async function LandingPage({ searchParams }: { searchParams: { waitlist?: string } }) {
  const user = await getCurrentUser();
  if (user) redirect("/chat");

  return (
    <div className={`${archivo.className} bg-white`}>
      <div className="overflow-hidden bg-brand-700 text-white">
        <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-4 sm:px-8">
          <span className="flex items-center gap-2.5 text-xl font-bold">
            <Image src="/icon.svg" alt="" width={32} height={32} unoptimized className="rounded-lg ring-1 ring-white/30" />
            Motiv.ai
          </span>
          <Link href="/login" className="-mr-3 rounded-lg px-3 py-3 font-semibold hover:bg-white/10">
            Log in
          </Link>
        </header>

        <main className="mx-auto grid max-w-6xl gap-12 px-5 pt-8 sm:px-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-16 lg:pt-10">
          <div className="lg:self-center lg:pb-16">
            <h1 className="text-balance text-[2.5rem] font-bold leading-[1.05] tracking-tight sm:text-6xl" style={{ fontStretch: "112%" }}>
              An AI coach that holds you to your goals
            </h1>
            <p className="mt-5 max-w-lg text-lg leading-relaxed text-brand-100">
              Motiv turns a goal into a plan, helps you pick each day&apos;s tasks, and checks in to see they got done.
            </p>
            <div id="waitlist" className="mt-8 max-w-lg">
              <WaitlistForm result={searchParams.waitlist} />
            </div>
          </div>

          <Phone
            img="coach"
            alt="A chat in which the coach follows up on a rainy-day run and offers an evening check-in"
            className="mx-auto mb-14 w-[280px] self-start sm:w-[310px] lg:mb-16"
            priority
          />
        </main>
      </div>

      <section className="mx-auto max-w-6xl px-5 py-16 sm:px-8 sm:py-24">
        <h2 className="text-3xl font-bold tracking-tight sm:text-4xl" style={{ fontStretch: "112%" }}>
          How Motiv works
        </h2>
        <div className="mt-10 grid gap-14 lg:grid-cols-3 lg:gap-8">
          {FEATURES.map((f) => (
            <div key={f.img} className="md:grid md:grid-cols-2 md:items-center md:gap-10 lg:block">
              <div className="h-[380px] overflow-hidden rounded-3xl bg-brand-100 px-8 pt-8">
                <Phone img={f.img} alt={f.alt} className="mx-auto max-w-[270px]" />
              </div>
              <div className="mt-5 md:mt-0 lg:mt-5">
                <h3 className="text-xl font-bold">{f.title}</h3>
                <p className="mt-2 leading-relaxed text-slate-600">{f.body}</p>
              </div>
            </div>
          ))}
        </div>
        <p className="mt-8 text-sm text-slate-500">Screens are from the app, shown with sample data.</p>
      </section>

      <section className="bg-brand-950 text-white">
        <div className="mx-auto flex max-w-6xl flex-col items-start gap-6 px-5 py-14 sm:px-8 md:flex-row md:items-center md:justify-between">
          <h2 className="text-balance text-3xl font-bold tracking-tight" style={{ fontStretch: "112%" }}>
            Get an email when Motiv opens
          </h2>
          <a href="#waitlist-email" className="rounded-xl bg-white px-6 py-3.5 font-semibold text-brand-950 hover:bg-brand-50">
            Join the waitlist
          </a>
        </div>
        <footer className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-1 border-t border-white/15 px-5 py-5 text-sm text-brand-200 sm:px-8">
          <span>© {new Date().getFullYear()} Motiv.ai</span>
          <Link href="/signup" className="py-2 hover:text-white">
            Have an invite code? Create your account
          </Link>
        </footer>
      </section>
    </div>
  );
}
