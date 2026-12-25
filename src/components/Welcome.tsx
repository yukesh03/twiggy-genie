"use client";

import Link from "next/link";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  Clock,
  Code2,
  Mic,
  Sparkles,
  Utensils,
} from "lucide-react";
import { BrandMark } from "./AppShell";
import { FoodArt } from "./FoodArt";

export function HeroBowl() {
  return (
    <div className="hero-bowl" aria-hidden="true">
      <div className="orbit" />
      <img
        src="/genie/biryani.webp"
        alt=""
        width="520"
        height="520"
        fetchPriority="high"
      />
      <Sparkles className="star-a" />
      <Sparkles className="star-b" />
      <div className="sample-request">
        <Mic size={18} /> Veg biryani under ₹300
      </div>
      <div className="sample-result">
        <img src="/genie/genie.svg" width="46" height="44" alt="" />
        <div>
          <b>Veg Dum Biryani</b>
          <small>
            <Clock size={13} /> 26 min <span>·</span> ₹284 total
          </small>
        </div>
        <Check
          className="size-6 rounded-full bg-lime-pop p-1"
          strokeWidth={3}
        />
      </div>
    </div>
  );
}

type Preset = { label: string; email: string; badge: string; detail: string };

export function Welcome<T extends Preset>({
  presets,
  loading,
  onLaunch,
  error,
  children,
}: {
  presets: T[];
  loading: string | null;
  onLaunch: (profile: T) => void;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="welcome">
      <header>
        <nav className="landing-wrap" aria-label="Main">
          <BrandMark />
          <Link href="/browse" className="browse-link hidden sm:flex">
            <Utensils size={16} /> Restaurants
          </Link>
          <Link href="/login">Sign in</Link>
          <Link href="/login?tab=signup" className="primary-cta blue-fill">
            Create account <ArrowUpRight size={16} />
          </Link>
        </nav>
      </header>
      <main>
        <div className="landing-wrap welcome-hero">
          <div className="hero-copy">
            <span className="eyebrow">
              <Sparkles size={16} /> AI food ordering
            </span>
            <h1>
              Tell Genie what
              <br />
              you’re <em>craving.</em>
            </h1>
            <p>
              Say it in English or Hinglish. Genie checks your food preferences,
              allergies and budget, then shows you the bill before you order.
            </p>
            <div className="hero-actions">
              <button
                type="button"
                className="primary-cta blue-fill"
                onClick={() => {
                  const section = document.getElementById("demo");
                  section?.scrollIntoView({ behavior: "smooth", block: "center" });
                  const firstBtn = section?.querySelector<HTMLButtonElement>("button");
                  if (firstBtn) {
                    setTimeout(() => {
                      firstBtn.focus({ preventScroll: true });
                      firstBtn.classList.add("ring-4", "ring-lime-pop");
                      setTimeout(
                        () => firstBtn.classList.remove("ring-4", "ring-lime-pop"),
                        1800
                      );
                    }, 350);
                  }
                }}
              >
                Try a demo <ArrowRight size={19} />
              </button>
              <Link className="secondary-cta" href="/browse">
                Browse restaurants
              </Link>
            </div>
            <ul className="hero-counts">
              <li>
                <b>120</b> restaurants
              </li>
              <li>
                <b>3,000</b> dishes
              </li>
              <li>
                <b>6</b> cities
              </li>
            </ul>
          </div>
          <HeroBowl />
        </div>
        <section
          className="demo-section"
          id="demo"
          aria-labelledby="demo-title"
        >
          <div className="landing-wrap">
            <div className="demo-heading">
              <h2 id="demo-title">Choose a demo profile</h2>
              <span>One click to try Genie with sample orders</span>
            </div>
            {error && (
              <p role="alert" className="mb-3 text-danger">
                {error}
              </p>
            )}
            <div className="demo-cards">
              {presets.map((preset, index) => (
                <button
                  key={preset.email}
                  type="button"
                  disabled={loading !== null}
                  onClick={() => onLaunch(preset)}
                >
                  <FoodArt
                    name={
                      [
                        "Masala Dosa",
                        "Jeera Rice",
                        "Hyderabadi Chicken Biryani",
                      ][index]
                    }
                  />
                  <span>
                    <b>
                      {loading === preset.email ? "Signing in…" : preset.label}
                    </b>
                    <small>
                      {preset.detail.split(" · ").slice(0, 2).join(" · ")}
                    </small>
                    <strong>{preset.badge}</strong>
                  </span>
                  <ArrowRight size={19} />
                </button>
              ))}
            </div>
            <details className="example">
              <summary>
                See a sample order preview <ChevronDown size={16} />
              </summary>
              <div className="mx-auto max-w-sm">{children}</div>
            </details>
          </div>
        </section>
      </main>
      <footer className="landing-wrap">
        <span>Twiggy Genie · Food ordering demo</span>
        <Link href="/mcp-console">
          <Code2 size={16} /> MCP, evaluation & safety lab{" "}
          <ArrowUpRight size={15} />
        </Link>
      </footer>
    </div>
  );
}
