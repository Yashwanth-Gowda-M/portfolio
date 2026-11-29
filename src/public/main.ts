import { createClient } from '@supabase/supabase-js';

interface PortfolioPayload {
  configured: boolean;
  error?: string;
  profile: {
    name: string;
    title: string;
    location: string;
    projectsCompleted: number;
    availabilityStatus: string;
  } | null;
  intro: string;
  experience: Array<{
    id: string;
    company: string;
    role: string;
    from: string;
    to: string | null;
    roles: string[];
    skills: string[];
  }>;
  education: Array<{
    id: string;
    level: string;
    institute: string;
    yop: string;
    marks: string;
  }>;
  certs: Array<{
    id: string;
    name: string;
    issuer: string;
    from: string;
    to: string | null;
    url: string;
  }>;
  skills: Record<string, string[]>;
  achievements: Array<{
    id: string;
    title: string;
    desc: string;
    img: string;
    url: string;
  }>;
  projects: Array<{
    id: string;
    title: string;
    desc: string;
    img: string;
    statusLabel?: string;
    tech: string[];
    urls: Array<{ label: string; url: string }>;
  }>;
  contact: {
    email: string;
    phone: string;
    location: string;
    whatsappUrl: string;
    instagramUrl: string;
  };
  socialLinks: Array<{
    id: string;
    platform: string;
    label: string;
    url: string;
  }>;
  resumeConfig: {
    filename_prefix?: string;
    header_note?: string;
    ats_footer?: string;
    include_sections?: Record<string, boolean>;
  } | null;
  websiteConfig: {
    site_title?: string;
    site_description?: string;
    brand_prompt_text?: string;
    hero_status_label?: string;
    contact_subtitle?: string;
    footer_text?: string;
    default_theme?: 'dark' | 'light';
  } | null;
  aiGreeting?: string;
}

interface ChatMessage {
  id: string;
  session_id: string;
  sender_type: 'VISITOR' | 'AI' | 'ADMIN' | 'SYSTEM';
  sender_name: string;
  content: string;
  metadata?: {
    type?: string;
    whatsappUrl?: string;
    instagramUrl?: string;
  };
  created_at: string;
}

interface VisitorSessionInfo {
  id: string;
  full_name: string;
  visitor_category: string;
  profile_source: string;
  email: string;
  status: 'AI_ACTIVE' | 'WAITING_FOR_ADMIN' | 'ADMIN_TAKEOVER' | 'CLOSED';
  escalation_status?: string;
  escalation_deadline_at?: string | null;
}

const $ = <T extends Element = HTMLElement>(s: string): T | null => document.querySelector<T>(s);
const E = (s: unknown): string =>
  String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] || c));

const safeHref = (raw: string | undefined | null): string => {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (trimmed.startsWith('mailto:') || trimmed.startsWith('tel:')) return trimmed;
  try {
    const u = new URL(trimmed);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : '';
  } catch {
    return '';
  }
};

const MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const idx = (d: string) => {
  const parts = d.split('-').map(Number);
  return parts[0] * 12 + (parts[1] || 1) - 1;
};
const nowIdx = () => {
  const n = new Date();
  return n.getFullYear() * 12 + n.getMonth();
};
const fmt = (d: string | null | undefined) =>
  d ? (d.includes('-') ? MN[+d.split('-')[1] - 1] + ' ' : '') + d.split('-')[0] : 'Present';
const fe = (d: string | null | undefined) => (d ? fmt(d) : 'No expiry');

function totalMonths(experience: PortfolioPayload['experience']): number {
  const r = experience
    .map((e) => [idx(e.from), e.to ? idx(e.to) : nowIdx()] as [number, number])
    .sort((a, b) => a[0] - b[0]);
  let t = 0;
  let cs: number | null = null;
  let ce: number | null = null;
  r.forEach(([s, e]) => {
    if (cs === null) {
      cs = s;
      ce = e;
    } else if (s <= ce!) {
      ce = Math.max(ce!, e);
    } else {
      t += ce! - cs + 1;
      cs = s;
      ce = e;
    }
  });
  if (cs !== null) t += ce! - cs + 1;
  return t;
}

const yrs = (exp: PortfolioPayload['experience']) => Math.round((totalMonths(exp) / 12) * 10) / 10;
const dur = (e: { from: string; to: string | null }) => {
  const m = Math.max(1, (e.to ? idx(e.to) : nowIdx()) - idx(e.from) + 1);
  return `${Math.floor(m / 12)} yr ${m % 12} mo`;
};
const certOk = (c: { to: string | null }) => !c.to || idx(c.to) >= nowIdx();

const W = (cmd: string, body: string) =>
  `<div class="win card rv"><div class="wb"><i></i><i></i><i></i><b>${E(cmd)}</b></div><div class="wc">${body}</div></div>`;
const cx = (c: string) => `style="--c:${c}"`;
const lk = (u: string | null | undefined, t: string) => {
  const href = safeHref(u);
  return href ? `<a href="${E(href)}" target="_blank" rel="noopener noreferrer">${E(t)}</a>` : '<span class="mu">-</span>';
};

let activePortfolio: PortfolioPayload | null = null;

function renderEmptyWindow(cmd: string, message: string) {
  return W(cmd, `<div class="mu" style="padding:12px 0">${E(message)}</div>`);
}

function renderPortfolio(D: PortfolioPayload) {
  activePortfolio = D;
  const siteCfg = D.websiteConfig;

  if (siteCfg?.site_title) {
    document.title = siteCfg.site_title;
    const ogTitle = document.querySelector('meta[property="og:title"]');
    if (ogTitle) ogTitle.setAttribute('content', siteCfg.site_title);
  }
  if (siteCfg?.site_description) {
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) metaDesc.setAttribute('content', siteCfg.site_description);
  }

  const brandEl = $('nav b');
  if (brandEl && siteCfg?.brand_prompt_text) {
    brandEl.textContent = siteCfg.brand_prompt_text;
  }
  const heroSt = $('#hero .st');
  if (heroSt && siteCfg?.hero_status_label) {
    heroSt.textContent = siteCfg.hero_status_label;
  }
  const contactSub = $('#contact .sub');
  if (contactSub && siteCfg?.contact_subtitle) {
    contactSub.textContent = siteCfg.contact_subtitle;
  }
  const footerEl = $('footer');
  if (footerEl && siteCfg?.footer_text) {
    footerEl.textContent = siteCfg.footer_text;
  }

  const hName = $('#hName');
  const hTitle = $('#hTitle');
  if (!D.profile) {
    if (hName) hName.textContent = 'Portfolio Control Plane';
    if (hTitle) hTitle.textContent = 'No published profile found in Supabase yet. Visit /AdminLogin to publish content.';
  } else {
    if (hName) hName.textContent = D.profile.name;
    if (hTitle) hTitle.textContent = D.profile.title;
  }

  const slug = (D.profile?.name || 'engineer').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const totalYrs = yrs(D.experience);
  const okc = D.certs.filter(certOk).length;
  const projectsCount = D.profile?.projectsCompleted ?? D.projects.length;
  const locationText = D.profile?.location || D.contact?.location || 'Not specified';

  // Hero terminal readout
  (() => {
    const cmd = `kubectl describe engineer ${slug}`;
    const out = $('#tout');
    const c = $('#tcmd');
    if (!out || !c) return;
    out.innerHTML = '';
    c.textContent = '';
    const fast = matchMedia('(prefers-reduced-motion:reduce)').matches;
    const rows: Array<[string, string]> = D.profile
      ? [
          ['Name', D.profile.name],
          ['Role', D.profile.title],
          ['Experience', `${totalYrs} years`],
          ['Projects', `${projectsCount}+ delivered`],
          ['Certifications', `${okc} valid`],
          ['Location', locationText],
          ['Conditions', D.profile.availabilityStatus || 'Ready=True  OpenToWork=True'],
        ]
      : [
          ['Status', 'Awaiting published portfolio records'],
          ['Source', 'Supabase PostgreSQL (Single Source of Truth)'],
          ['Admin CMS', '/AdminLogin'],
        ];
    let i = 0;
    const ty = () => {
      c.textContent = '$ ' + cmd.slice(0, ++i);
      if (i < cmd.length) {
        setTimeout(ty, fast ? 0 : 28);
      } else {
        rows.forEach(([k, v], j) =>
          setTimeout(
            () => out.insertAdjacentHTML('beforeend', `<div class="kv"><span class="k">${E(k)}:</span><span>${E(v)}</span></div>`),
            fast ? 0 : j * 140
          )
        );
        setTimeout(
          () => out.insertAdjacentHTML('beforeend', '<div class="s" style="margin-top:8px">$ <span class="cur"></span></div>'),
          fast ? 0 : rows.length * 140 + 100
        );
      }
    };
    ty();
  })();

  // About section
  const aboutEl = $('#about');
  if (aboutEl) {
    const summaryText = D.intro || 'No professional summary published yet.';
    aboutEl.innerHTML =
      `<h2 class="rv">About me<code>kubectl describe</code></h2><p class="sub rv">Live metrics queried from Supabase PostgreSQL.</p><div class="grid">` +
      W(
        `kubectl describe engineer ${slug}`,
        `<div class="kv"><span class="k">Name:</span><span>${E(D.profile?.name || '—')}</span></div>` +
          `<div class="kv"><span class="k">Role:</span><span>${E(D.profile?.title || '—')}</span></div>` +
          `<div class="kv"><span class="k">Location:</span><span>${E(locationText)}</span></div>` +
          `<div class="kv"><span class="k">Summary:</span><span id="sumBox" class="sg"><span class="sg1">${E(summaryText)}</span><span class="sg2"><span id="sumT"></span><span class="cur" id="sumC"></span></span></span></div>`
      ) +
      W(
        'kubectl top engineer',
        `<div class="kv"><span class="mu">EXPERIENCE</span><div><span class="o"><span id="mYears">0</span> yrs</span><div class="bar"><span data-w="${Math.min(100, (totalYrs / 15) * 100)}"></span></div></div></div>` +
          `<div class="kv"><span class="mu">PROJECTS</span><div><span class="o"><span id="mProj">0</span>+ delivered</span><div class="bar"><span data-w="${Math.min(100, projectsCount * 2)}"></span></div></div></div>` +
          `<div class="kv"><span class="mu">CERTS VALID</span><div><span class="o">${okc}/${D.certs.length}</span><div class="bar"><span data-w="${D.certs.length ? (okc / D.certs.length) * 100 : 0}"></span></div></div></div>`
      ) +
      `</div>`;
  }

  // Experience
  const expEl = $('#expList');
  if (expEl) {
    if (D.experience.length === 0) {
      expEl.innerHTML = renderEmptyWindow('kubectl rollout history deployment/career', 'No work experience entries published yet.');
    } else {
      const exs = [...D.experience].sort((a, b) => idx(b.from) - idx(a.from));
      const EC = '.4fr 2.6fr 1.2fr .9fr .9fr 1fr .9fr';
      expEl.innerHTML = W(
        'kubectl rollout history deployment/career',
        `<div class="tr h" ${cx(EC)}><span>REV</span><span>ROLE</span><span>COMPANY</span><span>FROM</span><span>TO</span><span>DURATION</span><span>STATUS</span></div>` +
          exs
            .map(
              (e, i) =>
                `<details class="tr"><summary ${cx(EC)}><span class="mu">${exs.length - i}</span><span class="k">${E(e.role)}</span><span>${E(e.company)}</span><span>${E(fmt(e.from))}</span><span>${E(fmt(e.to))}</span><span>${E(dur(e))}</span><span class="${e.to ? 'mu' : 's'}">${e.to ? 'Completed' : 'Active'}</span></summary><div class="dd"><div class="dl">Responsibilities</div><ul>${e.roles.map((r) => `<li>${E(r)}</li>`).join('')}</ul><div class="dl">Tech stack</div><div class="sk">${e.skills.map((s) => `<span class="pill">${E(s)}</span>`).join('')}</div></div></details>`
            )
            .join('') +
          `<div class="mu" style="padding-top:10px"># click a revision to expand responsibilities · total ${totalYrs} years</div>`
      );
    }
  }

  // Education
  const eduEl = $('#eduList');
  if (eduEl) {
    eduEl.className = '';
    if (D.education.length === 0) {
      eduEl.innerHTML = renderEmptyWindow('cat education.yaml', 'No education records published yet.');
    } else {
      eduEl.innerHTML = W(
        'cat education.yaml',
        `<div class="mu">apiVersion: v1<br>kind: ConfigMap</div><div class="k">data:</div>` +
          D.education
            .map(
              (e) =>
                `<div style="margin-left:14px;padding:4px 0"><div><span class="o">- </span><span class="k">level:</span> <span class="s">"${E(e.level)}"</span></div><div style="margin-left:16px"><span class="k">institute:</span> <span class="s">"${E(e.institute)}"</span><br><span class="k">yearOfPassing:</span> <span class="o">${E(e.yop)}</span><br><span class="k">marks:</span> <span class="s">"${E(e.marks)}"</span></div></div>`
            )
            .join('')
      );
    }
  }

  // Certifications
  const certEl = $('#certList');
  if (certEl) {
    certEl.className = '';
    if (D.certs.length === 0) {
      certEl.innerHTML = renderEmptyWindow('kubectl get secrets --type=certification', 'No certifications published yet.');
    } else {
      const CC = '2.2fr 1.3fr .9fr .9fr .8fr .7fr';
      certEl.innerHTML = W(
        'kubectl get secrets --type=certification',
        `<div class="tr h" ${cx(CC)}><span>NAME</span><span>ISSUER</span><span>VALID-FROM</span><span>EXPIRES</span><span>STATUS</span><span>URL</span></div>` +
          D.certs
            .map(
              (c) =>
                `<div class="tr" ${cx(CC)}><span class="k">${E(c.name)}</span><span>${E(c.issuer)}</span><span>${E(fmt(c.from))}</span><span>${E(fe(c.to))}</span><span class="${certOk(c) ? 's' : 'bd'}">${certOk(c) ? 'Valid' : 'Expired'}</span>${lk(c.url, 'verify')}</div>`
            )
            .join('')
      );
    }
  }

  // Skills
  const skillEl = $('#skillList');
  const ico = ['🚀', '☁️', '📈', '🛡️', '⚙️'];
  if (skillEl) {
    const entries = Object.entries(D.skills);
    if (entries.length === 0) {
      skillEl.className = '';
      skillEl.innerHTML = renderEmptyWindow('docker ps --services', 'No skill categories published yet.');
    } else {
      skillEl.className = 'grid';
      skillEl.innerHTML = entries
        .map(
          ([g, s], i) =>
            `<div class="card tilt rv"><h3>${ico[i % 5]} ${E(g)}</h3><div class="mono ps" style="margin-top:10px"><div class="psh"><span>CONTAINER</span><span>IMAGE</span><span>STATUS</span></div>${s
              .map(
                (x) =>
                  `<div><span>${(Math.abs([...x].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7)) >>> 0)
                    .toString(16)
                    .padStart(8, '0')}</span><span>${E(
                    x.toLowerCase().replace(/[^a-z0-9.]+/g, '-').replace(/^-|-$/g, '')
                  )}:latest</span><span class="st">Running</span></div>`
              )
              .join('')}</div></div>`
        )
        .join('');
    }
  }

  // Achievements
  const achEl = $('#achList');
  if (achEl) {
    achEl.className = '';
    if (D.achievements.length === 0) {
      achEl.innerHTML = renderEmptyWindow('kubectl get jobs --field-selector=status=Complete', 'No achievements published yet.');
    } else {
      const AC = '1.5fr .8fr 3fr .8fr';
      achEl.innerHTML = W(
        'kubectl get jobs --field-selector=status=Complete',
        `<div class="tr h" ${cx(AC)}><span>NAME</span><span>COMPLETIONS</span><span>DESCRIPTION</span><span>PROOF</span></div>` +
          D.achievements
            .map((a) => {
              const imgHref = safeHref(a.img);
              const proofEl = imgHref
                ? `<a href="${E(imgHref)}" target="_blank" rel="noopener noreferrer"><img class="mi" src="${E(imgHref)}" alt=""></a>`
                : lk(a.url, 'open');
              return `<div class="tr" ${cx(AC)}><span class="k">${E(a.title)}</span><span class="s">1/1</span><span class="mu">${E(a.desc)}</span><span>${proofEl}</span></div>`;
            })
            .join('')
      );
    }
  }

  // Projects
  const projEl = $('#projList');
  if (projEl) {
    if (D.projects.length === 0) {
      projEl.innerHTML = renderEmptyWindow('kubectl get pods -l app=portfolio-projects', 'No projects published yet.');
    } else {
      projEl.innerHTML = D.projects
        .map((p) => {
          const imgHref = safeHref(p.img);
          return W(
            `kubectl describe pod ${p.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 28)}`,
            `<div style="font:700 19px Sora,sans-serif;color:var(--tx);padding:4px 0 6px">${E(p.title)}</div>` +
              `<div class="kv"><span class="k">Status:</span><span class="s">${E(p.statusLabel || 'Running')}</span></div>` +
              `<div class="kv"><span class="k">Description:</span><span class="mu" style="font-family:'Space Grotesk',sans-serif;font-size:14px">${E(p.desc)}</span></div>` +
              (imgHref ? `<div class="kv"><span class="k">Preview:</span><img class="mi" style="height:90px" src="${E(imgHref)}" alt="${E(p.title)}"></div>` : '') +
              `<div class="kv"><span class="k">Stack:</span><span>${(p.tech || []).map((t) => `<span class="pill">${E(t)}</span>`).join('')}</span></div>` +
              (p.urls.length ? `<div class="kv"><span class="k">Endpoints:</span><span>${p.urls.map((u) => lk(u.url, u.label)).join('<br>')}</span></div>` : '')
          );
        })
        .join('');
    }
  }

  // Contact & Social Links
  const contactEl = $('#contactList');
  if (contactEl) {
    contactEl.className = '';
    const C = D.contact;
    const rows: Array<[string, string]> = [];
    if (C.email) rows.push(['email', lk(`mailto:${C.email}`, C.email)]);
    if (C.phone) rows.push(['phone', lk(`tel:${C.phone.replace(/\s/g, '')}`, C.phone)]);
    for (const s of D.socialLinks) {
      rows.push([s.platform.toLowerCase(), lk(s.url, s.label)]);
    }
    if (C.location) rows.push(['location', `<span>${E(C.location)}</span>`]);

    if (rows.length === 0) {
      contactEl.innerHTML = renderEmptyWindow('kubectl get ingress contact', 'No contact records published yet.');
    } else {
      contactEl.innerHTML = W(
        'kubectl get ingress contact',
        `<div class="tr h" ${cx('1fr 3fr')}><span>HOST</span><span>ADDRESS</span></div>` +
          rows.map(([k, v]) => `<div class="tr" ${cx('1fr 3fr')}><span class="k">${E(k)}</span>${v}</div>`).join('')
      );
    }
  }

  bindMotionAndLabels(D.intro || '', totalYrs, projectsCount);
}

function bindMotionAndLabels(introText: string, totalYrs: number, projectsCount: number) {
  const sumT = $('#sumT');
  const sumBox = $('#sumBox');
  if (sumT && sumBox) {
    const run = () => {
      if (matchMedia('(prefers-reduced-motion:reduce)').matches) {
        sumT.textContent = introText;
        $('#sumC')?.remove();
        return;
      }
      let i = 0;
      const step = () => {
        sumT.textContent = introText.slice(0, ++i);
        if (i < introText.length) setTimeout(step, 14);
        else setTimeout(() => $('#sumC')?.remove(), 1800);
      };
      step();
    };
    new IntersectionObserver(
      (es, o) => {
        if (es[0]?.isIntersecting) {
          o.disconnect();
          run();
        }
      },
      { threshold: 0.3 }
    ).observe(sumBox);
  }

  const io = new IntersectionObserver(
    (es) =>
      es.forEach((x) => {
        if (x.isIntersecting) {
          x.target.classList.add('on');
          x.target.querySelectorAll<HTMLElement>('[data-w]').forEach((b) => (b.style.width = `${b.dataset.w}%`));
          io.unobserve(x.target);
        }
      }),
    { threshold: 0.1 }
  );
  document.querySelectorAll('.rv').forEach((n) => io.observe(n));

  const count = (el: HTMLElement | null, to: number, dec: number) => {
    if (!el) return;
    let s: number | null = null;
    const f = (t: number) => {
      s = s || t;
      const p = Math.min((t - s) / 1000, 1);
      el.textContent = (to * p).toFixed(dec);
      if (p < 1) requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  };
  count($('#mYears'), totalYrs, 1);
  count($('#mProj'), projectsCount, 0);

  if (!matchMedia('(prefers-reduced-motion:reduce)').matches) {
    document.querySelectorAll<HTMLElement>('.tilt').forEach((c) => {
      c.addEventListener('mousemove', (e) => {
        const r = c.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width - 0.5;
        const y = (e.clientY - r.top) / r.height - 0.5;
        c.style.transform = `perspective(700px) rotateY(${x * 9}deg) rotateX(${-y * 9}deg) translateZ(6px)`;
      });
      c.addEventListener('mouseleave', () => (c.style.transform = ''));
    });
  }

  document.querySelectorAll('.win').forEach((w) => {
    const h = w.querySelector('.tr.h');
    if (!h) return;
    const L = [...h.children].map((c) => c.textContent?.trim() || '');
    w.querySelectorAll<HTMLElement>('.tr:not(.h)>span,details.tr>summary>span').forEach((sp) => {
      const k = [...(sp.parentElement?.children || [])].indexOf(sp);
      if (L[k] != null) sp.dataset.l = L[k];
    });
  });
}

// ===== Dynamic ATS Resume PDF Generator (from Supabase data) =====
function buildPDF(D: PortfolioPayload) {
  const LM = 50;
  const Wd = 495;
  const TM = 800;
  const pages: string[][] = [[]];
  let y = TM;
  const A = (s: string) =>
    String(s)
      .replace(/[–—]/g, '-')
      .replace(/[‘’]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/[^\x20-\x7E]/g, '')
      .replace(/[\\()]/g, '\\$&');
  const put = (x: number, t: string, f: number, sz: number) =>
    pages[pages.length - 1].push(`BT /F${f ? 2 : 1} ${sz} Tf ${x} ${y} Td (${t}) Tj ET`);
  const ln = (t: string, f = 0, sz = 10, ind = 0, bul = 0, gap = 0) => {
    const max = Math.floor((Wd - ind) / (sz * (f ? 0.56 : 0.52)));
    const rows: string[] = [];
    let cur = '';
    A(t)
      .split(' ')
      .forEach((w) => {
        if ((cur + ' ' + w).trim().length > max && cur) {
          rows.push(cur);
          cur = w;
        } else cur = (cur + ' ' + w).trim();
      });
    rows.push(cur);
    rows.forEach((r, i) => {
      if (y < 56) {
        pages.push([]);
        y = TM;
      }
      if (bul && !i) put(LM + ind - 10, '-', 0, sz);
      put(LM + ind, r, f, sz);
      y -= sz * 1.4;
    });
    y -= gap;
  };
  const hd = (t: string) => {
    y -= 8;
    ln(t, 1, 11);
    pages[pages.length - 1].push(`0.6 w ${LM} ${y + 11} m ${LM + Wd} ${y + 11} l S`);
    y -= 2;
  };

  const C_ = D.contact;
  const inc = D.resumeConfig?.include_sections || {};
  const show = (k: string) => inc[k] !== false;

  ln(D.profile?.name || 'Candidate', 1, 20, 0, 0, 2);
  ln(D.profile?.title || '', 0, 12);
  ln([C_.email, C_.phone, C_.location || D.profile?.location].filter(Boolean).join(' | '));
  if (D.socialLinks.length) {
    ln(D.socialLinks.map((s) => s.url).join(' | '));
  }
  if (D.resumeConfig?.header_note) {
    ln(D.resumeConfig.header_note, 0, 9.5, 0, 0, 2);
  }

  if (show('summary') && D.intro) {
    hd('SUMMARY');
    ln(D.intro);
  }
  if (show('skills') && Object.keys(D.skills).length) {
    hd('SKILLS');
    Object.entries(D.skills).forEach(([g, s]) => ln(`${g}: ${s.join(', ')}`, 0, 10, 0, 0, 2));
  }
  if (show('experience') && D.experience.length) {
    hd('WORK EXPERIENCE');
    D.experience.forEach((e) => {
      ln(`${e.role}, ${e.company}`, 1, 10.5);
      ln(`${fmt(e.from)} - ${fmt(e.to)}`, 0, 10, 0, 0, 2);
      e.roles.forEach((r) => ln(r, 0, 10, 14, 1));
      if (e.skills.length) ln(`Technologies: ${e.skills.join(', ')}`, 0, 10, 0, 0, 6);
    });
  }
  if (show('projects') && D.projects.length) {
    hd('PROJECTS');
    D.projects.forEach((p) => {
      ln(p.title, 1, 10.5);
      ln(p.desc);
      if (p.tech.length) ln(`Technologies: ${p.tech.join(', ')}`, 0, 10, 0, 0, 6);
    });
  }
  if (show('education') && D.education.length) {
    hd('EDUCATION');
    D.education.forEach((e) =>
      ln(`${e.level}, ${e.institute}, ${e.yop}${e.marks && e.marks !== '-' ? ', ' + e.marks : ''}`, 0, 10, 0, 0, 2)
    );
  }
  if (show('certifications') && D.certs.length) {
    hd('CERTIFICATIONS');
    D.certs.forEach((c) => ln(`${c.name}, ${c.issuer}, ${fmt(c.from)}${c.to ? ' to ' + fmt(c.to) : ''}`, 0, 10, 0, 0, 2));
  }
  if (show('achievements') && D.achievements.length) {
    hd('ACHIEVEMENTS');
    D.achievements.forEach((a) => ln(`${a.title}: ${a.desc}`, 0, 10, 14, 1, 2));
  }

  const o: string[] = [];
  const add = (s: string) => o.push(s);
  add('<</Type/Catalog/Pages 2 0 R>>');
  add('');
  add('<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>');
  add('<</Type/Font/Subtype/Type1/BaseFont/Helvetica-Bold/Encoding/WinAnsiEncoding>>');
  const kids: string[] = [];
  pages.forEach((pg) => {
    const c = pg.join('\n');
    add(`<</Length ${c.length}>>\nstream\n${c}\nendstream`);
    add(
      `<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R/F2 4 0 R>>>>/Contents ${o.length} 0 R>>`
    );
    kids.push(`${o.length} 0 R`);
  });
  o[1] = `<</Type/Pages/Kids[${kids.join(' ')}]/Count ${kids.length}>>`;
  let out = '%PDF-1.4\n';
  const off: number[] = [];
  o.forEach((b, i) => {
    off.push(out.length);
    out += `${i + 1} 0 obj\n${b}\nendobj\n`;
  });
  const xr = out.length;
  out +=
    `xref\n0 ${o.length + 1}\n0000000000 65535 f \n` +
    off.map((n) => String(n).padStart(10, '0') + ' 00000 n \n').join('') +
    `trailer\n<</Size ${o.length + 1}/Root 1 0 R>>\nstartxref\n${xr}\n%%EOF`;
  return new Blob([out], { type: 'application/pdf' });
}

(window as unknown as { getResume: () => void }).getResume = () => {
  if (!activePortfolio || !activePortfolio.profile) {
    const notice = $('#resumeToast');
    if (notice) {
      notice.textContent = 'Resume unavailable until profile data is published in Supabase.';
      notice.removeAttribute('hidden');
      setTimeout(() => notice.setAttribute('hidden', ''), 4000);
    }
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(buildPDF(activePortfolio));
  const prefix = activePortfolio.resumeConfig?.filename_prefix || activePortfolio.profile.name.replace(/\s+/g, '_') + '_Resume';
  a.download = `${prefix}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
};

// ===== Visitor Identity Gate & Real-Time AI Chat Widget =====
class VisitorChatController {
  private session: VisitorSessionInfo | null = null;
  private messages: ChatMessage[] = [];
  private seenMessageIds = new Set<string>();
  private ws: WebSocket | null = null;
  private pollTimer: number | null = null;
  private cooldownTimer: number | null = null;
  private resendCooldown = 0;
  private pendingFormData: {
    fullName: string;
    visitorCategory: string;
    profileSource: string;
    mobileCountryCode: string;
    mobileNumber: string;
    email: string;
  } | null = null;
  private step: 'LOADING' | 'FORM' | 'OTP' | 'CHAT' = 'LOADING';
  private publicLinks = { whatsappUrl: '', instagramUrl: '' };
  private supabasePublic: { url: string; anonKey: string } | null = null;
  private realtimeSubscribed = false;
  private pendingTyping = false;
  private optimisticText: string | null = null;

  async init() {
    const cw = $('#cw');
    const fab = $('#fab');
    const cxBtn = $('#cx');
    if (!cw || !fab || !cxBtn) return;

    (window as unknown as { openChat: () => void }).openChat = () => {
      cw.hidden = false;
      fab.setAttribute('aria-expanded', 'true');
      this.onOpen();
    };
    const close = () => {
      cw.hidden = true;
      fab.setAttribute('aria-expanded', 'false');
    };
    fab.addEventListener('click', () => (cw.hidden ? (window as unknown as { openChat: () => void }).openChat() : close()));
    cxBtn.addEventListener('click', close);
    addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !cw.hidden) close();
    });

    try {
      const cfgRes = await fetch('/api/public-config');
      if (cfgRes.ok) {
        const cfg = await cfgRes.json();
        this.publicLinks.whatsappUrl = cfg.whatsappUrl || '';
        this.publicLinks.instagramUrl = cfg.instagramUrl || '';
        this.supabasePublic = cfg.supabase || null;
      }
    } catch {
      // Safe fallback
    }

    await this.checkExistingSession();
  }

  private async onOpen() {
    if (this.step === 'LOADING') {
      await this.checkExistingSession();
    }
    setTimeout(() => {
      const target = this.step === 'CHAT' ? $('#ci') : this.step === 'OTP' ? $('#vOtp') : $('#vName');
      (target as HTMLElement | null)?.focus();
    }, 60);
  }

  private async checkExistingSession() {
    try {
      const res = await fetch('/api/visitor/session');
      if (res.ok) {
        const data = await res.json();
        if (data.authenticated && data.session) {
          this.session = data.session;
          this.setMessages(data.messages || []);
          this.step = 'CHAT';
          this.render();
          this.connectRealtime();
          return;
        }
      }
    } catch {
      // No active session
    }
    this.step = 'FORM';
    this.render();
  }

  private setMessages(list: ChatMessage[]) {
    this.messages = [];
    this.seenMessageIds.clear();
    for (const m of list) {
      if (!this.seenMessageIds.has(m.id)) {
        this.seenMessageIds.add(m.id);
        this.messages.push(m);
      }
    }
  }

  private appendMessage(msg: ChatMessage) {
    if (!msg || !msg.id || this.seenMessageIds.has(msg.id)) return;
    this.seenMessageIds.add(msg.id);
    this.messages.push(msg);
    if (msg.sender_type === 'VISITOR' && this.optimisticText && msg.content.trim() === this.optimisticText) {
      this.optimisticText = null;
    }
    if (msg.sender_type === 'AI' || msg.sender_type === 'ADMIN') {
      this.pendingTyping = false;
    }
    this.renderMessages();
  }

  private connectRealtime() {
    if (!this.session) return;

    // 1. WebSocket connection (Express Node server)
    if (!this.ws || this.ws.readyState === WebSocket.CLOSED) {
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      try {
        this.ws = new WebSocket(`${proto}//${location.host}/ws?role=visitor`);
        this.ws.onmessage = (ev) => {
          try {
            const evt = JSON.parse(ev.data);
            if (evt.event === 'chat:message' && evt.data) {
              this.appendMessage(evt.data);
            } else if (evt.event === 'session:status' && evt.data && this.session) {
              this.session.status = evt.data.status || this.session.status;
              this.updateStatusBadge();
            }
          } catch {
            // ignore malformed frame
          }
        };
        this.ws.onclose = () => {
          setTimeout(() => {
            if (this.session && this.session.status !== 'CLOSED') {
              this.connectRealtime();
            }
          }, 4000);
        };
      } catch {
        // WebSocket unavailable in serverless
      }
    }

    // 2. Supabase Realtime channel (works on both Vercel & Node)
    if (this.supabasePublic && !this.realtimeSubscribed) {
      this.realtimeSubscribed = true;
      try {
        const sb = createClient(this.supabasePublic.url, this.supabasePublic.anonKey);
        sb.channel(`visitor-${this.session.id}`)
          .on(
            'postgres_changes',
            { event: 'INSERT', schema: 'public', table: 'chat_messages', filter: `session_id=eq.${this.session.id}` },
            (payload) => {
              this.appendMessage(payload.new as ChatMessage);
            }
          )
          .on(
            'postgres_changes',
            { event: 'UPDATE', schema: 'public', table: 'visitor_sessions', filter: `id=eq.${this.session.id}` },
            (payload) => {
              const updated = payload.new as VisitorSessionInfo;
              if (this.session && updated?.status) {
                this.session.status = updated.status;
                this.updateStatusBadge();
              }
            }
          )
          .subscribe();
      } catch {
        // Fallback polling handles sync
      }
    }

    // 3. Authoritative server sync loop (ensures 5-minute escalation timeout also fires in serverless)
    if (!this.pollTimer) {
      this.pollTimer = window.setInterval(() => {
        this.syncMessages();
      }, 6000);
    }
  }

  private async syncMessages() {
    if (!this.session) return;
    try {
      const res = await fetch('/api/visitor/chat/messages');
      if (!res.ok) return;
      const data = await res.json();
      if (data.session && this.session) {
        const prevStatus = this.session.status;
        this.session.status = data.session.status;
        if (prevStatus !== this.session.status) {
          this.updateStatusBadge();
        }
      }
      for (const m of data.messages || []) {
        this.appendMessage(m);
      }
    } catch {
      // ignore transient poll errors
    }
  }

  private updateStatusBadge() {
    const titleEl = $('#chatTitle');
    const badge = $('#chatStatusBadge');
    const dot = $('#chatStatusDot');
    const ci = $<HTMLInputElement>('#ci');
    const sendBtn = $<HTMLButtonElement>('#cf button');
    if (!badge) return;

    if (this.step !== 'CHAT' || !this.session) {
      if (titleEl) titleEl.textContent = "Yashwanth's Assistant";
      badge.textContent = this.step === 'OTP' ? 'Email OTP verification' : 'Identity check · required';
      if (dot) dot.className = 'ch-dot warn';
      return;
    }

    const map: Record<VisitorSessionInfo['status'], { title: string; text: string; dot: string }> = {
      AI_ACTIVE: { title: "Yashwanth's Assistant", text: 'online · replies instantly', dot: 'ch-dot' },
      WAITING_FOR_ADMIN: { title: 'Yashwanth Gowda M', text: 'notifying Yashwanth (5m window)…', dot: 'ch-dot warn' },
      ADMIN_TAKEOVER: { title: 'Yashwanth Gowda M', text: 'live in chat', dot: 'ch-dot' },
      CLOSED: { title: 'Yashwanth Gowda M', text: 'session closed', dot: 'ch-dot bad' },
    };
    const info = map[this.session.status] || map.AI_ACTIVE;
    if (titleEl) titleEl.textContent = info.title;
    badge.textContent = info.text;
    if (dot) dot.className = info.dot;

    if (ci && sendBtn) {
      const disabled = this.session.status === 'CLOSED';
      ci.disabled = disabled;
      sendBtn.disabled = disabled;
      ci.placeholder =
        this.session.status === 'ADMIN_TAKEOVER'
          ? 'Message Yashwanth…'
          : this.session.status === 'WAITING_FOR_ADMIN'
            ? 'Waiting for Yashwanth (add details)…'
            : this.session.status === 'CLOSED'
              ? 'Session closed'
              : 'Type a message…';
    }
  }

  private render() {
    const cw = $('#cw');
    if (!cw) return;
    const body = cw.querySelector('#cwBody');
    if (!body) return;
    this.updateStatusBadge();

    if (this.step === 'LOADING') {
      body.innerHTML = `<div style="padding:24px;color:var(--mut);font-size:13px" class="mono">Checking verification session…</div>`;
      return;
    }

    if (this.step === 'FORM') {
      body.innerHTML = `
        <form id="vGateForm" class="vgate">
          <p class="vgate-h">Identity Verification Required</p>
          <p class="vgate-sub">Verify your details via email OTP before chatting with Yashwanth's AI assistant.</p>
          <label>Full Name<input id="vName" required minlength="2" maxlength="120" placeholder="Jane Doe" value="${E(this.pendingFormData?.fullName || '')}"></label>
          <label>Who are you?
            <select id="vCat" required>
              ${['HR', 'Consultancy', 'Hiring Manager', 'Visitor', 'Other']
                .map((o) => `<option value="${o}" ${this.pendingFormData?.visitorCategory === o ? 'selected' : ''}>${o}</option>`)
                .join('')}
            </select>
          </label>
          <label>How did you get my profile?
            <select id="vSrc" required>
              ${['WhatsApp Forward', 'Reference', 'Naukri', 'LinkedIn', 'Other']
                .map((o) => `<option value="${o}" ${this.pendingFormData?.profileSource === o ? 'selected' : ''}>${o}</option>`)
                .join('')}
            </select>
          </label>
          <label>Mobile Number
            <div class="vphone">
              <select id="vCode" aria-label="Country code">
                ${['+91', '+1', '+44', '+61', '+65', '+971', '+49', '+81']
                  .map((c) => `<option value="${c}" ${(this.pendingFormData?.mobileCountryCode || '+91') === c ? 'selected' : ''}>${c}</option>`)
                  .join('')}
              </select>
              <input id="vPhone" type="tel" required pattern="[0-9]{6,15}" placeholder="9876543210" value="${E(this.pendingFormData?.mobileNumber || '')}">
            </div>
          </label>
          <label>Company Email Address<input id="vEmail" type="email" required placeholder="name@company.com" value="${E(this.pendingFormData?.email || '')}"></label>
          <div id="vGateErr" class="verr" hidden></div>
          <button type="submit" class="btn" id="vSendOtpBtn" style="width:100%;margin:8px 0 0">Send Verification OTP</button>
        </form>
      `;

      $('#vGateForm')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const errEl = $('#vGateErr')!;
        const btn = $<HTMLButtonElement>('#vSendOtpBtn')!;
        errEl.hidden = true;
        const payload = {
          fullName: $<HTMLInputElement>('#vName')!.value.trim(),
          visitorCategory: $<HTMLSelectElement>('#vCat')!.value,
          profileSource: $<HTMLSelectElement>('#vSrc')!.value,
          mobileCountryCode: $<HTMLSelectElement>('#vCode')!.value,
          mobileNumber: $<HTMLInputElement>('#vPhone')!.value.replace(/\D/g, ''),
          email: $<HTMLInputElement>('#vEmail')!.value.trim(),
        };
        this.pendingFormData = payload;
        btn.disabled = true;
        btn.textContent = 'Sending OTP…';
        try {
          const res = await fetch('/api/visitor/auth/request-otp', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
            body: JSON.stringify(payload),
          });
          const data = await res.json();
          if (!res.ok) {
            errEl.textContent = data.error || 'Failed to send OTP.';
            errEl.hidden = false;
            btn.disabled = false;
            btn.textContent = 'Send Verification OTP';
            return;
          }
          this.startCooldown(data.resendCooldownSeconds || 60);
          this.step = 'OTP';
          this.render();
        } catch {
          errEl.textContent = 'Network error sending OTP.';
          errEl.hidden = false;
          btn.disabled = false;
          btn.textContent = 'Send Verification OTP';
        }
      });
      return;
    }

    if (this.step === 'OTP') {
      body.innerHTML = `
        <form id="vOtpForm" class="vgate">
          <p class="vgate-h">Enter Email OTP</p>
          <p class="vgate-sub">We sent a 6-digit verification code to <strong>${E(this.pendingFormData?.email || '')}</strong>.</p>
          <label>6-Digit Verification Code<input id="vOtp" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required placeholder="123456" style="letter-spacing:6px;text-align:center;font-family:'JetBrains Mono',monospace;font-size:18px"></label>
          <div id="vOtpErr" class="verr" hidden></div>
          <button type="submit" class="btn" id="vVerifyBtn" style="width:100%;margin:8px 0 0">Verify & Start Chat</button>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;gap:8px">
            <button type="button" class="btn alt" id="vResendBtn" style="margin:0;padding:7px 12px;font-size:12px" ${this.resendCooldown > 0 ? 'disabled' : ''}>${
              this.resendCooldown > 0 ? `Resend in ${this.resendCooldown}s` : 'Resend OTP'
            }</button>
            <button type="button" class="btn alt" id="vBackBtn" style="margin:0;padding:7px 12px;font-size:12px">Edit details</button>
          </div>
        </form>
      `;

      $('#vBackBtn')?.addEventListener('click', () => {
        this.step = 'FORM';
        this.render();
      });

      $('#vResendBtn')?.addEventListener('click', async () => {
        if (!this.pendingFormData || this.resendCooldown > 0) return;
        const errEl = $('#vOtpErr')!;
        errEl.hidden = true;
        const res = await fetch('/api/visitor/auth/request-otp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
          body: JSON.stringify(this.pendingFormData),
        });
        const data = await res.json();
        if (!res.ok) {
          errEl.textContent = data.error || 'Could not resend OTP.';
          errEl.hidden = false;
          if (data.retryAfterSeconds) this.startCooldown(data.retryAfterSeconds);
          return;
        }
        this.startCooldown(data.resendCooldownSeconds || 60);
      });

      $('#vOtpForm')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!this.pendingFormData) return;
        const errEl = $('#vOtpErr')!;
        const btn = $<HTMLButtonElement>('#vVerifyBtn')!;
        errEl.hidden = true;
        btn.disabled = true;
        btn.textContent = 'Verifying…';
        try {
          const res = await fetch('/api/visitor/auth/verify-otp', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
            body: JSON.stringify({
              email: this.pendingFormData.email,
              otp: $<HTMLInputElement>('#vOtp')!.value.trim(),
            }),
          });
          const data = await res.json();
          if (!res.ok) {
            errEl.textContent = data.error || 'Invalid OTP.';
            errEl.hidden = false;
            btn.disabled = false;
            btn.textContent = 'Verify & Start Chat';
            return;
          }
          this.session = data.session;
          this.setMessages(data.messages || []);
          this.step = 'CHAT';
          this.render();
          this.connectRealtime();
        } catch {
          errEl.textContent = 'Network error verifying OTP.';
          errEl.hidden = false;
          btn.disabled = false;
          btn.textContent = 'Verify & Start Chat';
        }
      });
      return;
    }

    // CHAT STEP
    body.innerHTML = `
      <div id="log" aria-live="polite"></div>
      <div class="chips" id="chips" aria-label="Quick questions"></div>
      <form id="cf">
        <input id="ci" placeholder="Type a message…" aria-label="Ask a question" autocomplete="off">
        <button type="submit" aria-label="Send message" title="Send">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/></svg>
        </button>
      </form>
    `;

    const chips = $('#chips');
    if (chips) {
      chips.innerHTML = ['Total experience', 'Skills', 'Certifications', 'Projects', 'Location preferences']
        .map((t) => `<button type="button">${E(t)}</button>`)
        .join('');
      chips.addEventListener('click', (e) => {
        const target = e.target as HTMLElement;
        if (target.tagName === 'BUTTON') {
          this.sendChatMessage(target.textContent || '');
        }
      });
    }

    $('#cf')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = $<HTMLInputElement>('#ci');
      const v = input?.value.trim() || '';
      if (v && input) {
        input.value = '';
        this.sendChatMessage(v);
      }
    });

    this.updateStatusBadge();
    this.renderMessages();
  }

  private startCooldown(seconds: number) {
    this.resendCooldown = seconds;
    if (this.cooldownTimer) clearInterval(this.cooldownTimer);
    this.cooldownTimer = window.setInterval(() => {
      this.resendCooldown = Math.max(0, this.resendCooldown - 1);
      const btn = $<HTMLButtonElement>('#vResendBtn');
      if (btn) {
        btn.disabled = this.resendCooldown > 0;
        btn.textContent = this.resendCooldown > 0 ? `Resend in ${this.resendCooldown}s` : 'Resend OTP';
      }
      if (this.resendCooldown <= 0 && this.cooldownTimer) {
        clearInterval(this.cooldownTimer);
        this.cooldownTimer = null;
      }
    }, 1000);
  }

  private formatChatTime(iso?: string): string {
    try {
      const d = iso ? new Date(iso) : new Date();
      if (Number.isNaN(d.getTime())) return '';
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  }

  private createTickSvg(): SVGSVGElement {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 18 12');
    svg.setAttribute('class', 'mtick');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.6');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    path.setAttribute('d', 'M1.5 6.5l3 3 6.5-7M6.5 6.5l3 3 6.5-7');
    svg.appendChild(path);
    return svg;
  }

  private renderMessages() {
    const log = $('#log');
    if (!log) return;
    log.innerHTML = '';

    const items: ChatMessage[] = [...this.messages];
    if (this.optimisticText) {
      items.push({
        id: 'optimistic-msg',
        session_id: this.session?.id || '',
        sender_type: 'VISITOR',
        sender_name: 'You',
        content: this.optimisticText,
        created_at: new Date().toISOString(),
      });
    }

    for (const m of items) {
      const isEscalationTimeout = m.metadata?.type === 'ESCALATION_TIMEOUT';

      if (m.sender_type === 'SYSTEM' && !isEscalationTimeout) {
        const sys = document.createElement('div');
        sys.className = 'm sys';
        sys.textContent = m.content;
        log.appendChild(sys);
        continue;
      }

      const div = document.createElement('div');
      div.className = m.sender_type === 'VISITOR' ? 'm u' : m.sender_type === 'ADMIN' ? 'm b adm' : 'm b';

      if (m.sender_type === 'ADMIN') {
        const sender = document.createElement('div');
        sender.className = 'msender';
        sender.textContent = `${m.sender_name || 'Yashwanth Gowda M'} · Live`;
        div.appendChild(sender);
      } else if (m.sender_type === 'AI' || isEscalationTimeout) {
        const sender = document.createElement('div');
        sender.className = 'msender';
        sender.textContent = 'AI Assistant';
        div.appendChild(sender);
      }

      const bodyText = document.createElement('div');
      bodyText.className = 'mbody';
      bodyText.textContent = m.content;
      div.appendChild(bodyText);

      if (isEscalationTimeout) {
        const wa = safeHref(m.metadata?.whatsappUrl || this.publicLinks.whatsappUrl);
        const ig = safeHref(m.metadata?.instagramUrl || this.publicLinks.instagramUrl);
        if (wa || ig) {
          const actions = document.createElement('div');
          actions.className = 'mact';
          if (wa) {
            const a = document.createElement('a');
            a.href = wa;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            a.className = 'btn';
            a.textContent = 'Message on WhatsApp';
            actions.appendChild(a);
          }
          if (ig) {
            const a = document.createElement('a');
            a.href = ig;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            a.className = 'btn alt';
            a.textContent = 'Reach out on Instagram';
            actions.appendChild(a);
          }
          div.appendChild(actions);
        }
      }

      const meta = document.createElement('div');
      meta.className = 'mmeta';
      const timeSpan = document.createElement('span');
      timeSpan.textContent = this.formatChatTime(m.created_at);
      meta.appendChild(timeSpan);
      if (m.sender_type === 'VISITOR') {
        meta.appendChild(this.createTickSvg());
      }
      div.appendChild(meta);

      log.appendChild(div);
    }

    if (this.pendingTyping) {
      const typing = document.createElement('div');
      typing.className = 'm b typing';
      typing.setAttribute('aria-label', 'Assistant is typing');
      typing.innerHTML = '<i></i><i></i><i></i>';
      log.appendChild(typing);
    }

    log.scrollTop = log.scrollHeight;
  }

  private formatChatError(raw: unknown): string {
    const str = String(raw || '').trim();
    if (!str) return 'AI assistant is temporarily busy. Please try again in a few seconds.';
    if (str.startsWith('{')) {
      try {
        const parsed = JSON.parse(str) as { error?: { code?: number; message?: string; status?: string } };
        if (parsed?.error?.code === 503 || parsed?.error?.status === 'UNAVAILABLE') {
          return 'The AI assistant is experiencing temporary high demand. Please try sending your message again in a few seconds.';
        }
        if (parsed?.error?.message) return parsed.error.message;
      } catch {
        // ignore parse failure
      }
    }
    return str;
  }

  private async sendChatMessage(text: string) {
    const msg = text.trim();
    if (!msg || !this.session || this.session.status === 'CLOSED') return;

    const input = $<HTMLInputElement>('#ci');
    const sendBtn = $<HTMLButtonElement>('#cf button');
    if (input) input.disabled = true;
    if (sendBtn) sendBtn.disabled = true;

    this.optimisticText = msg;
    this.pendingTyping = this.session.status !== 'ADMIN_TAKEOVER';
    this.renderMessages();

    try {
      const res = await fetch('/api/visitor/chat/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({ message: msg }),
      });
      const data = await res.json();
      this.optimisticText = null;
      this.pendingTyping = false;
      if (data.visitorMessage) this.appendMessage(data.visitorMessage);
      if (data.replyMessage) this.appendMessage(data.replyMessage);
      if (!res.ok && data.error) {
        this.appendMessage({
          id: `err-${Date.now()}`,
          session_id: this.session.id,
          sender_type: 'SYSTEM',
          sender_name: 'System',
          content: this.formatChatError(data.error),
          created_at: new Date().toISOString(),
        });
      }
      if (data.sessionStatus && this.session) {
        this.session.status = data.sessionStatus;
        this.updateStatusBadge();
      }
      this.renderMessages();
    } catch {
      this.optimisticText = null;
      this.pendingTyping = false;
      this.appendMessage({
        id: `err-${Date.now()}`,
        session_id: this.session.id,
        sender_type: 'SYSTEM',
        sender_name: 'System',
        content: 'Network error sending message. Please try again.',
        created_at: new Date().toISOString(),
      });
    } finally {
      this.optimisticText = null;
      this.pendingTyping = false;
      if (input && this.session.status !== 'CLOSED') input.disabled = false;
      if (sendBtn && this.session.status !== 'CLOSED') sendBtn.disabled = false;
      input?.focus();
    }
  }
}

// ===== Infrastructure SVG Background, Nav Highlight, Theme Switcher =====
function initChrome() {
  // Infrastructure SVG
  (() => {
    const P = (a: number[][]) => a.map((q) => q.join(',')).join(' ');
    const R = (n: number) => +n.toFixed(1);
    const T = (x: number, y: number, k: number, i: string) =>
      `<g transform="translate(${x} ${y})${k !== 1 ? ` scale(${k})` : ''}">${i}</g>`;
    const tx = (x: number, y: number, t: string, a = 'middle') => `<text x="${x}" y="${y}" text-anchor="${a}">${t}</text>`;
    const pk = (p: string, d: number, b: number) =>
      `<circle class="pk" r="3"><animateMotion dur="${d}s" begin="${b}s" repeatCount="indefinite" path="${p}"/></circle>`;
    const flow = (p: string, c = '', d = 3, n = 2) =>
      `<path class="fw ${c}" d="${p}"/>` + Array.from({ length: n }, (_, i) => pk(p, d, R((i * d) / n))).join('');
    const ring = (r: number, n: number, o = 0) =>
      Array.from({ length: n }, (_, k) => [R(r * Math.cos((k * 2 * Math.PI) / n + o)), R(r * Math.sin((k * 2 * Math.PI) / n + o))]);

    const rack = (d: number) => {
      let u = '';
      for (let k = 0; k < 4; k++) {
        const y = -32 + k * 17;
        u += `<rect class="s" x="-24" y="${y}" width="48" height="13" rx="2"/><circle class="led" cx="-18" cy="${y + 6.5}" r="1.8" style="animation-delay:${R(d + k * 0.37)}s"/><path class="s" d="M-10,${y + 4.5} H18 M-10,${y + 8.5} H18" stroke-opacity=".5"/><circle class="s" cx="21" cy="${y + 6.5}" r="0.1"/>`;
      }
      return `<rect class="f a" x="-30" y="-38" width="60" height="76" rx="4"/>${u}<path class="s" d="M-26,38 v4 M26,38 v4"/>`;
    };
    const pod = (x: number, y: number, d: number, c = '') =>
      `<g class="pod ${c}" style="animation-delay:${d}s" transform="translate(${x} ${y})"><rect class="f g" x="-8" y="-6" width="16" height="12" rx="2"/><path class="s g" d="M-3,-6 V6 M3,-6 V6" stroke-opacity=".6"/></g>`;
    const user = `<rect class="f" x="-20" y="-16" width="40" height="26" rx="3"/><path class="s" d="M-27,16 H27 L21,10 H-21 Z"/><circle class="s a" cx="0" cy="-5" r="4"/><path class="s a" d="M-9,5 q9,-10 18,0"/>`;
    const cloud = `<path class="f a" d="M-22,14 C-36,14 -36,-6 -20,-6 C-18,-22 6,-26 12,-10 C30,-12 36,14 20,14 Z"/><circle class="s a" cx="-1" cy="2" r="8"/><path class="s a" d="M-9,2 H7 M-1,-6 q-5,8 0,16 M-1,-6 q5,8 0,16"/>`;
    const waf = `<path class="f g" d="M0,-24 L20,-16 V2 C20,14 8,22 0,26 C-8,22 -20,14 -20,2 V-16 Z"/><path class="s g" d="M-20,-3 H20 M-17,9 H15 M-6,-18 V-3 M7,-3 V9 M-3,9 V20" stroke-opacity=".75"/>`;
    const alb = `<polygon class="f o alb" points="${P(ring(28, 6, Math.PI / 6))}"/><path class="s o" d="M-15,0 H-3 M-3,0 L10,-11 M-3,0 H10 M-3,0 L10,11"/><circle class="dt o" cx="12" cy="-12" r="2.4"/><circle class="dt o" cx="12" cy="0" r="2.4"/><circle class="dt o" cx="12" cy="12" r="2.4"/>`;
    const db = (c: string) =>
      `<path class="f ${c}" d="M-17,-16 v32 a17,6 0 0 0 34,0 v-32"/><ellipse class="f ${c}" cx="0" cy="-16" rx="17" ry="6"/><path class="s ${c}" d="M-17,-3 a17,6 0 0 0 34,0 M-17,9 a17,6 0 0 0 34,0"/>`;
    const s3 = `<path class="f o" d="M-20,-12 L-15,20 Q0,27 15,20 L20,-12"/><ellipse class="f o" cx="0" cy="-12" rx="20" ry="6"/><path class="s o" d="M-17.5,2 Q0,9 17.5,2"/>`;
    const git = `<circle class="s a" cx="-10" cy="-13" r="4"/><circle class="s a" cx="-10" cy="13" r="4"/><circle class="s a" cx="11" cy="-4" r="4"/><path class="s a" d="M-10,-9 V9 M-10,3 C-10,-4 11,3 11,0"/>`;
    const gear = `<g class="spin"><circle class="s a" r="10"/><circle class="s a" r="4"/>${Array.from({ length: 8 }, (_, k) => {
      const a = (k * Math.PI) / 4,
        c = Math.cos(a),
        n = Math.sin(a);
      return `<path class="s a" style="stroke-width:3.2" d="M${R(11 * c)},${R(11 * n)} L${R(15.5 * c)},${R(15.5 * n)}"/>`;
    }).join('')}</g>`;
    const scan = `<path class="f g" d="M0,-18 L15,-12 V2 C15,11 6,16 0,19 C-6,16 -15,11 -15,2 V-12 Z"/><path class="s g scan" d="M-12,0 H12"/><path class="s g" d="M-6,1 L-2,6 L7,-6"/>`;
    const reg = `<rect class="f a" x="-18" y="2" width="15" height="11" rx="1.5"/><rect class="f a" x="-1" y="2" width="15" height="11" rx="1.5"/><rect class="f a" x="-10" y="-11" width="15" height="11" rx="1.5"/><path class="s a" d="M-22,17 H22"/>`;
    const argo = `<g class="spin"><path class="s o" d="M-11,0 A11,11 0 0 1 8,-8 M8,-8 L10,-14 M8,-8 L2,-7"/><path class="s o" d="M11,0 A11,11 0 0 1 -8,8 M-8,8 L-10,14 M-8,8 L-2,7"/></g><circle class="dt o" r="2.5"/>`;
    const helm = `<g class="spin slow"><polygon class="f a" points="${P(ring(15, 7, -Math.PI / 2))}"/>${ring(15, 7, -Math.PI / 2)
      .map((p) => `<path class="s a" d="M0,0 L${p[0]},${p[1]}"/><circle class="dt" cx="${p[0]}" cy="${p[1]}" r="2.2"/>`)
      .join('')}<circle class="s a" r="4"/></g>`;
    const lock = `<rect class="f g" x="-9" y="-2" width="18" height="14" rx="2"/><path class="s g" d="M-5,-2 V-7 a5,5 0 0 1 10,0 V-2"/><circle class="dt g" cx="0" cy="5" r="1.8"/>`;
    const bell = `<path class="f o" d="M-8,7 V-2 a8,8 0 0 1 16,0 V7 L11,10 H-11 Z"/><path class="s o" d="M-3,13 a3,3 0 0 0 6,0"/>`;
    const logs = `<rect class="f" x="-9" y="-12" width="18" height="24" rx="2"/><path class="s" d="M-5,-6 H5 M-5,-1 H5 M-5,4 H2"/>`;
    const dash = (w: number, h: number) => {
      const x0 = -w / 2,
        y0 = -h / 2;
      return `<rect class="f o" x="${x0}" y="${y0}" width="${w}" height="${h}" rx="8"/><path class="s" d="M${x0},${y0 + 20} H${w / 2}" stroke-opacity=".6"/><circle class="dt r" cx="${x0 + 12}" cy="${y0 + 10}" r="3"/><circle class="dt o" cx="${x0 + 24}" cy="${y0 + 10}" r="3"/><circle class="dt g" cx="${x0 + 36}" cy="${y0 + 10}" r="3"/><path class="s" d="M-100,50 H-5 M-100,28 H-5 M-100,6 H-5 M-100,-16 H-5" stroke-opacity=".22"/><path class="s o" style="stroke-width:1.1;stroke-opacity:.35" d="M-100,36 L-86,22 L-72,30 L-58,8 L-44,16 L-30,-6 L-16,4 L-5,-12"/><path class="s o ecg" d="M-100,36 L-86,22 L-72,30 L-58,8 L-44,16 L-30,-6 L-16,4 L-5,-12"/>${[
        22, 34, 18, 40, 28, 46,
      ]
        .map(
          (v, i) =>
            `<rect class="br" x="${14 + i * 15}" y="${50 - v}" width="9" height="${v}" rx="1.5" fill="var(--oc)" fill-opacity=".6" style="animation-delay:${R(i * 0.3)}s"/>`
        )
        .join('')}<path class="s a" d="M16,-22 a20,20 0 0 1 40,0" style="stroke-dasharray:3 4"/>${tx(36, -14, 'cpu 62%')}`;
    };

    let s = '';
    s += tx(448, 28, 'ci/cd pipeline', 'start');
    (
      [
        [470, git, 'git push'],
        [590, gear, 'build'],
        [710, scan, 'trivy scan'],
        [830, reg, 'ecr registry'],
        [950, argo, 'argocd sync'],
      ] as Array<[number, string, string]>
    ).forEach(([x, i, l], k) => {
      s += T(x, 54, 0.85, i) + tx(x, 88, l) + (k < 4 ? flow(`M${x + 26},54 H${x + 94}`, 'b', 2, 1) : '');
    });
    s += flow('M978,54 H1034 V122', '', 2.6, 2);
    s += `<rect class="dz" x="385" y="104" width="690" height="590" rx="18"/>` + tx(400, 122, 'vpc · 10.0.0.0/16 · eks-cluster prod', 'start') + T(1034, 140, 0.9, helm) + tx(1012, 144, 'control plane', 'end');

    const cy0 = 400;
    s += T(80, cy0, 1, user) + tx(80, cy0 + 44, 'clients') + T(170, cy0, 1, cloud) + tx(170, cy0 + 44, 'route53 · cdn') + T(255, cy0, 1, waf) + tx(255, cy0 + 44, 'waf') + T(340, cy0, 1, alb) + tx(340, cy0 + 46, 'alb · ingress');
    ['M110,400 H132', 'M208,400 H233', 'M278,400 H310'].forEach((p) => (s += flow(p, '', 1.2, 1)));

    (
      [
        [220, 'us-east-1a', '10.0.1.0/24'],
        [400, 'us-east-1b', '10.0.2.0/24'],
        [580, 'us-east-1c', '10.0.3.0/24'],
      ] as Array<[number, string, string]>
    ).forEach(([cy, az, cd], i) => {
      const ing = `M368,400 H378 V${cy + 8} H441`;
      s += flow(ing, '', 3.2, 2);
      s += `<rect class="dz" x="420" y="${cy - 65}" width="620" height="130" rx="14" style="animation-duration:10s"/>` + tx(436, cy - 48, `${az} · ${cd}`, 'start');
      [475, 675, 875].forEach((x, j) => {
        const d = R(i * 0.6 + j * 0.45);
        s +=
          T(x, cy + 8, 0.9, rack(d)) +
          tx(x, cy + 58, 'ec2 worker') +
          [
            [42, -14],
            [64, -14],
            [42, 8],
            [64, 8],
            [42, 30],
            [64, 30],
          ]
            .map(([dx, dy], k) => pod(x + dx, cy + dy, R(d + k * 0.35)))
            .join('');
        if (j < 2) s += flow(`M${x + 84},${cy + 8} H${x + 192}`, 'b', 2.4, 1);
      });
      if (i === 1) s += pod(761, 386, 0, 'hpa');
    });

    s +=
      `<rect class="dz" x="1090" y="130" width="245" height="215" rx="14"/>` +
      tx(1106, 150, 'data tier · private subnets', 'start') +
      T(1145, 235, 1, db('a')) +
      tx(1145, 276, 'primary') +
      T(1215, 235, 1, db('')) +
      tx(1215, 276, 'replica') +
      T(1290, 235, 1, s3) +
      tx(1290, 276, 's3') +
      flow('M1166,235 H1194', '', 1.4, 1) +
      flow('M1236,235 H1266', 'b', 2, 1);

    s +=
      `<rect class="dz" x="1090" y="400" width="245" height="285" rx="14"/>` +
      tx(1106, 420, 'observability · prometheus · grafana', 'start') +
      T(1212, 525, 1, dash(215, 130)) +
      T(1135, 636, 1.1, lock) +
      tx(1135, 666, 'vault') +
      T(1212, 636, 1.1, bell) +
      tx(1212, 666, 'alerts') +
      T(1290, 636, 1.1, logs) +
      tx(1290, 666, 'logs');

    s += flow('M960,228 H1056 V232 H1124', '', 3.4, 2) + flow('M960,408 H1056 V240 H1124', '', 4, 1) + flow('M960,588 H1056 V530 H1103', 'b', 3.6, 2);

    document.body.insertAdjacentHTML(
      'afterbegin',
      `<svg id="infra" viewBox="25 0 1340 740" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false"><g id="pg">${s}</g></svg>`
    );

    const svg = $<SVGSVGElement>('#infra');
    if (svg) {
      if (matchMedia('(prefers-reduced-motion:reduce)').matches) {
        svg.querySelectorAll('animateMotion').forEach((n) => n.remove());
      } else {
        addEventListener('mousemove', (e) => {
          const pg = $('#pg');
          if (pg) {
            pg.style.transform = `translate(${-(e.clientX / innerWidth - 0.5) * 16}px,${-(e.clientY / innerHeight - 0.5) * 12}px)`;
          }
        });
        document.addEventListener('visibilitychange', () => (document.hidden ? svg.pauseAnimations() : svg.unpauseAnimations()));
      }
      const fit = () => {
        const a = innerWidth / innerHeight;
        svg.setAttribute('viewBox', a < 1 ? '385 96 700 610' : '25 0 1340 740');
        svg.setAttribute('preserveAspectRatio', a < 1.55 || a > 2.05 ? 'xMidYMid meet' : 'xMidYMid slice');
      };
      fit();
      let rt: number | undefined;
      addEventListener('resize', () => {
        clearTimeout(rt);
        rt = window.setTimeout(fit, 120);
      });
      addEventListener('orientationchange', fit);
    }
  })();

  // Nav highlight
  (() => {
    const nav = $('nav');
    const ni = $('#ni');
    if (!nav || !ni) return;
    const links = [...nav.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')];
    const secs = links.map((a) => document.getElementById(a.getAttribute('href')!.slice(1)));
    let cur = -1;
    const mark = (i: number) => {
      if (i === cur || !links[i]) return;
      cur = i;
      links.forEach((a, k) => {
        a.classList.toggle('on', k === i);
        if (k === i) a.setAttribute('aria-current', 'true');
        else a.removeAttribute('aria-current');
      });
      const a = links[i];
      ni.style.left = a.offsetLeft + 12 + 'px';
      ni.style.width = a.offsetWidth - 24 + 'px';
      ni.style.opacity = '1';
      nav.scrollTo({ left: a.offsetLeft - nav.clientWidth / 2 + a.offsetWidth / 2, behavior: 'smooth' });
    };
    const calc = () => {
      const probe = Math.max(160, innerHeight * 0.35);
      let i = 0;
      secs.forEach((s, k) => {
        if (s && s.getBoundingClientRect().top <= probe) i = k;
      });
      if (innerHeight + scrollY >= document.documentElement.scrollHeight - 4) i = secs.length - 1;
      mark(i);
    };
    let t = 0;
    addEventListener(
      'scroll',
      () => {
        cancelAnimationFrame(t);
        t = requestAnimationFrame(calc);
      },
      { passive: true }
    );
    const re = () => {
      cur = -1;
      calc();
    };
    addEventListener('resize', re);
    re();
    document.fonts?.ready.then(re);
  })();

  // Theme switcher
  (() => {
    const r = document.documentElement;
    const b = $('#tg');
    if (!b) return;
    const set = (t: string) => {
      r.dataset.theme = t;
      b.setAttribute('aria-checked', String(t === 'dark'));
      b.setAttribute('aria-label', 'Switch to ' + (t === 'dark' ? 'light' : 'dark') + ' theme');
      try {
        localStorage.setItem('th', t);
      } catch {
        // ignore storage errors
      }
    };
    set(r.dataset.theme || 'dark');
    b.addEventListener('click', () => set(r.dataset.theme === 'dark' ? 'light' : 'dark'));
  })();
}

async function boot() {
  initChrome();
  const chat = new VisitorChatController();
  chat.init();

  try {
    const res = await fetch('/api/portfolio');
    const data = (await res.json()) as PortfolioPayload;
    if (!res.ok) {
      const banner = $('#dbNotice');
      if (banner) {
        banner.textContent = data.error || 'Unable to load portfolio from Supabase.';
        banner.removeAttribute('hidden');
      }
      renderPortfolio({
        configured: Boolean(data.configured),
        profile: null,
        intro: '',
        experience: [],
        education: [],
        certs: [],
        skills: {},
        achievements: [],
        projects: [],
        contact: { email: '', phone: '', location: '', whatsappUrl: '', instagramUrl: '' },
        socialLinks: [],
        resumeConfig: null,
        websiteConfig: null,
      });
      return;
    }
    renderPortfolio(data);
  } catch {
    const banner = $('#dbNotice');
    if (banner) {
      banner.textContent = 'Unable to reach portfolio API. Verify server and Supabase connection.';
      banner.removeAttribute('hidden');
    }
  }
}

boot();
