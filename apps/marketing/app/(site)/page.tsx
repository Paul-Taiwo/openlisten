import Image from 'next/image';

import { Icon } from '../../../web/components/Icon.tsx';
import { EarScene } from '../../components/site/EarScene.tsx';
import { InboxFrame } from '../../components/site/InboxFrame.tsx';
import { MotionControl } from '../../components/site/MotionControl.tsx';
import { RevealObserver } from '../../components/site/RevealObserver.tsx';
import { appSignInUrl } from '../../lib/appSignInUrl.ts';
import { REPO_URL, SITE_ICON, SOURCE_NAMES } from '../../lib/constants.ts';

export default function HomePage() {
  const signInUrl = appSignInUrl();
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="nav">
        <a className="wordmark" href="#" aria-label="Openlisten home">
          <Image
            src={SITE_ICON}
            alt=""
            width={32}
            height={32}
            loading="eager"
          />
          Openlisten<span className="alpha">PRE-ALPHA</span>
        </a>
        <nav aria-label="Main">
          <a href="#how">How it works</a>
          <a href="#desk">Take a listen</a>
          <a href="#yours">Why self-host?</a>
        </nav>
        <a className="nav-app" href={signInUrl}>
          Sign in
        </a>
        <a className="nav-github" href={REPO_URL}>
          GitHub <span aria-hidden="true">↗</span>
        </a>
        <MotionControl />
      </header>
      <main id="main">
        <section className="hero wrap">
          <div className="hero-copy">
            <p className="eyebrow">
              <span className="live-dot"></span> YOUR PRODUCT IS PART OF THE
              CONVERSATION
            </p>
            <h1>
              A little less noise.
              <br />A lot more <em>signal.</em>
              <svg
                className="underline"
                viewBox="0 0 340 20"
                aria-hidden="true"
              >
                <path d="M4 14Q160 0 333 9" />
              </svg>
            </h1>
            <p className="hero-description">
              Somewhere, someone needs what you’re building. <br />
              Hear them. Understand the context. Know what’s next.
            </p>
            <div className="hero-actions">
              <a className="button primary" href="#start">
                Start listening <span>↗</span>
              </a>
              <a className="text-link" href="#desk">
                Explore the listening desk <span>↓</span>
              </a>
            </div>
            <div className="hero-footnote">
              <span>Open source</span>
              <i></i>
              <span>Self-hosted</span>
              <i></i>
              <span>Your keys. Your data.</span>
            </div>
          </div>
          <EarScene>
            <div className="orbit orbit-one"></div>
            <div className="orbit orbit-two"></div>
            <span className="art-note">
              A GOOD LISTENER
              <br />
              GOES A LONG WAY.
            </span>
            <Image
              className="ear"
              src="/assets/listening-social.png"
              alt="A colorful illustrated ear surrounded by X, Reddit, GitHub and Bluesky conversations"
              width={1254}
              height={1254}
              loading="eager"
              fetchPriority="high"
            />
            <div className="floating-note note-a">
              <span className="note-dot"></span>“Does anyone know a tool for
              this?”<small>A conversation worth hearing</small>
            </div>
            <div className="floating-note note-b">
              <span className="tiny-wave" aria-hidden="true">
                <i></i>
                <i></i>
                <i></i>
                <i></i>
              </span>
              Listening for what matters
            </div>
            <div className="art-coordinate">01 / LISTEN CLOSELY</div>
          </EarScene>
        </section>
        <div className="sources-strip wrap">
          <p>Good conversations happen everywhere.</p>
          <div className="source-names">
            {SOURCE_NAMES.map(([icon, name]) => (
              <span key={icon}>
                <Icon set="brand" name={icon} />
                {name}
              </span>
            ))}
          </div>
        </div>
        <section className="intro wrap reveal" id="how">
          <p className="eyebrow">LESS SCROLLING. MORE UNDERSTANDING.</p>
          <div className="intro-layout">
            <h2>
              The internet talks.
              <br />
              <em>Make sense of it.</em>
            </h2>
            <p>
              A bug report buried in a thread. A question you could answer. A
              mention in a language your usual tools miss. Openlisten brings
              those moments into one clear place.
            </p>
          </div>
          <div className="steps">
            <article>
              <span className="step-num">01</span>
              <h3>Tune into your world</h3>
              <p>
                Add your product, keywords and sources. Connect your own
                credentials, with a cap on paid requests.
              </p>
              <div className="mini-keywords">
                <span>your product</span>
                <span>@yourhandle</span>
                <span>that common typo</span>
              </div>
            </article>
            <article>
              <span className="step-num">02</span>
              <h3>Find the useful signals</h3>
              <p>
                Your chosen AI scores relevance and labels intent. See the
                original conversation alongside a clear summary.
              </p>
              <div className="mini-labels">
                <span>Bug</span>
                <span>Question</span>
                <span>Lead</span>
              </div>
            </article>
            <article>
              <span className="step-num">03</span>
              <h3>Give them somewhere to go</h3>
              <p>
                Get a daily brief, route alerts to your team, or let your agent
                explore the context through MCP.
              </p>
              <div className="mini-delivery">
                Brief → Slack → Linear → Your agent
              </div>
            </article>
          </div>
        </section>
        <section className="desk-section" id="desk">
          <div className="wrap">
            <div className="section-top reveal">
              <div>
                <p className="eyebrow">A FEEL FOR YOUR LISTENING DESK</p>
                <h2>
                  There’s a signal
                  <br />
                  <em>in here for you.</em>
                </h2>
              </div>
              <p>
                Search, filter and select a mention.
                <br />
                This is sample data, made for exploring.
              </p>
            </div>
            <div className="real-inbox-frame reveal">
              <InboxFrame />
            </div>
            <p className="desk-caption">
              The real inbox components, with invented sample data. All demo
              actions stay in your browser.
            </p>
          </div>
        </section>
        <section className="context wrap reveal">
          <div className="context-copy">
            <p className="eyebrow">CONTEXT IS EVERYTHING</p>
            <h2>
              “My transfer
              <br />
              still dey <em>pending.</em>”
            </h2>
            <p>
              People don’t talk in neat categories. Region packs help Openlisten
              understand local phrases and the context behind them.
            </p>
            <p>Built on a global core. Starting with a Nigeria pack.</p>
            <span className="pack-label">
              NG{' '}
              <span>
                Nigeria pack
                <br />
                <small>Local knowledge. Clearer signals.</small>
              </span>
            </span>
          </div>
          <div className="context-art">
            <span className="context-quote">
              Not just a mention.
              <br />A moment to understand.
            </span>
            <div className="conversation-paper">
              <span className="paper-top">
                PUBLIC CONVERSATION → LOCAL CONTEXT
              </span>
              <p>
                “My transfer still dey pending.
                <br />
                Anyone else seeing this?”
              </p>
              <div className="paper-rule"></div>
              <span className="label complaint">Complaint</span>
              <span className="label pending-label">Pending transfer</span>
              <p className="paper-summary">
                A customer is asking about a delayed transfer.
              </p>
              <div className="paper-bottom">
                <span>NG / Nigeria pack</span>
                <span>Invented example ↗</span>
              </div>
            </div>
            <svg className="scribble" viewBox="0 0 220 90" aria-hidden="true">
              <path d="M5 53Q78 0 125 28T190 56M166 52l28 7-9-26" />
            </svg>
          </div>
        </section>
        <section className="ownership" data-theme="dark" id="yours">
          <div className="wrap">
            <div className="ownership-head reveal">
              <p className="eyebrow">YOUR SERVER. YOUR RULES.</p>
              <h2>
                A listening tool
                <br />
                that <em>belongs to you.</em>
              </h2>
              <p>
                Run Openlisten on your infrastructure.
                <br />
                Choose what connects, what it costs, and where the data lives.
              </p>
            </div>
            <div className="ownership-grid">
              <article className="reveal">
                <span className="feature-icon">⌂</span>
                <h3>A home for your data</h3>
                <p>
                  Self-host with Docker Compose, Postgres and Redis. No public
                  SaaS account required.
                </p>
              </article>
              <article className="reveal">
                <span className="feature-icon">✳</span>
                <h3>Your choice of intelligence</h3>
                <p>
                  Bring OpenAI or Anthropic keys, or use a local model through
                  Ollama.
                </p>
                <div className="provider-pills">
                  <span>OpenAI</span>
                  <span>Anthropic</span>
                  <span>Ollama</span>
                </div>
              </article>
              <article className="reveal">
                <span className="feature-icon">◴</span>
                <h3>Spend with boundaries</h3>
                <p>
                  Set your X and AI budgets. Estimated costs are checked before
                  paid requests are admitted.
                </p>
                <div className="budget-meter">
                  <span></span>
                </div>
                <small>Your cap is a boundary, not a suggestion.</small>
              </article>
              <article className="reveal">
                <span className="feature-icon">⌘</span>
                <h3>Let your agent listen, too</h3>
                <p>
                  Scoped MCP tokens let agents search mentions, read briefs and
                  work with your team’s context.
                </p>
                <span className="mono">Your workspace → Your agent</span>
              </article>
            </div>
          </div>
        </section>
        <section className="faq wrap reveal">
          <div>
            <p className="eyebrow">A FEW GOOD QUESTIONS</p>
            <h2>
              Before you
              <br />
              <em>tune in.</em>
            </h2>
          </div>
          <div className="faq-list">
            <details>
              <summary>
                Is Openlisten free?<span>+</span>
              </summary>
              <p>
                The code is open source under the MIT license. You cover your
                hosting and any paid APIs you choose to connect. Check the
                repository for current setup requirements.
              </p>
            </details>
            <details>
              <summary>
                Where do conversations come from?<span>+</span>
              </summary>
              <p>
                X, Hacker News, GitHub, Bluesky, Reddit, RSS and Lobsters. X
                uses the official API with your own key. Some sources need your
                own credentials and access approval.
              </p>
            </details>
            <details>
              <summary>
                Does it work with a local AI model?<span>+</span>
              </summary>
              <p>
                Yes. Ollama connects through an OpenAI-compatible address, so
                you can run classification with your own local model.
              </p>
            </details>
            <details>
              <summary>
                Is it ready for production?<span>+</span>
              </summary>
              <p>
                Openlisten is pre-alpha and under active development. Review the
                roadmap, current limitations and deployment guidance before
                relying on it for your team.
              </p>
            </details>
          </div>
        </section>
        <section className="start wrap reveal" id="start">
          <div className="start-wave" aria-hidden="true">
            <i></i>
            <i></i>
            <i></i>
            <i></i>
            <i></i>
            <i></i>
            <i></i>
          </div>
          <p className="eyebrow">BUILD SOMETHING. HEAR SOMETHING.</p>
          <h2>
            Your next good idea
            <br />
            might already be <em>out there.</em>
          </h2>
          <p>Give the conversation a place to land.</p>
          <div className="start-actions">
            <a className="button primary" href={`${REPO_URL}#quickstart`}>
              Self-host Openlisten <span>↗</span>
            </a>
            <a className="text-link" href={REPO_URL}>
              Explore the source <span>↗</span>
            </a>
          </div>
          <span className="small-print">
            Pre-alpha · Open source · Made for people who listen
          </span>
        </section>
      </main>
      <footer className="wrap">
        <a className="wordmark" href="#">
          <Image src={SITE_ICON} alt="" width={28} height={28} />
          Openlisten
        </a>
        <span>A clear place to listen.</span>
        <div>
          <a href={signInUrl}>Sign in ↗</a>
          <a href={REPO_URL}>GitHub ↗</a>
          <a href={`${REPO_URL}/blob/main/LICENSE`}>MIT license ↗</a>
          <a href={`${REPO_URL}#roadmap-and-limits`}>Roadmap ↗</a>
        </div>
        <small>© 2026 Openlisten</small>
      </footer>
      <RevealObserver />
    </>
  );
}
