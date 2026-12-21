/**
 * The Privacy Policy, Terms of Use and Cookie Policy. Each list below says
 * what the system really does; change them together with the code they
 * describe. Raise a version when its text changes in a way people must agree
 * to again (TERMS_VERSION) or choose again (COOKIE_CONSENT_VERSION).
 *
 * Safe to import from client and server code.
 */

/** People agree to this version of the Terms and Privacy Policy when they sign in. */
export const TERMS_VERSION = "2026-12-19";
/** The cookie choice is asked again when this changes. */
export const COOKIE_CONSENT_VERSION = 2;
export const LEGAL_UPDATED = "22 December 2026";

/** A paragraph, or a list when it is an array. */
export type LegalBlock = string | string[] | { table: { head: string[]; rows: string[][] } };
export type LegalSection = { id: string; title: string; body: LegalBlock[] };
export type LegalDoc = { slug: "privacy" | "terms" | "cookies"; title: string; summary: string; sections: LegalSection[] };

/** Fills in the mall's contact details. */
type Contact = { name: string; email: string; address: string };

/* ---------- what is stored in the browser (Cookie Policy) ---------- */

export type StoredItem = { name: string; kind: string; set: string; purpose: string; lasts: string };

export const NECESSARY_ITEMS: StoredItem[] = [
  { name: "srmall_sid", kind: "Cookie", set: "SR Mall", purpose: "Keeps you signed in. It holds a signed session id, not your password.", lasts: "8 hours, or until you sign out" },
  { name: "srmall_ws", kind: "Cookie", set: "SR Mall", purpose: "Remembers which shop a tenant with several shops last worked in.", lasts: "1 year" },
  { name: "srmall_consent", kind: "Cookie", set: "SR Mall", purpose: "Remembers your cookie choice, so we don't ask on every page.", lasts: "6 months" },
  { name: "srmall_session", kind: "Local storage", set: "SR Mall", purpose: "Your name and role, so pages show the right menus after a reload.", lasts: "Until you sign out" },
  { name: "sb-…-auth-token", kind: "Local storage", set: "Supabase (for SR Mall)", purpose: "Only after signing in with Google: the sign-in token Google returns.", lasts: "Until you sign out" },
  { name: "srmall_google_portal, srmall_google_return", kind: "Session storage", set: "SR Mall", purpose: "Where to bring you back after Google sign-in.", lasts: "Until the tab is closed" },
  { name: "theme", kind: "Local storage", set: "SR Mall", purpose: "Light or dark mode, when you pick one.", lasts: "Until you clear it" },
  { name: "sr_mall_favorites", kind: "Local storage", set: "SR Mall", purpose: "Shops you saved as favourites on this device.", lasts: "Until you clear it" },
  { name: "srmall_saved_replies", kind: "Local storage", set: "SR Mall", purpose: "Staff only: reply templates saved on this device.", lasts: "Until you clear it" },
  { name: "sr_public_config, pending_chat_open, scroll_to_featured", kind: "Session storage", set: "SR Mall", purpose: "Page settings kept for this visit, so pages load faster.", lasts: "Until the tab is closed" },
];

export const SECURITY_ITEMS: StoredItem[] = [
  {
    name: "Google reCAPTCHA (_GRECAPTCHA and Google cookies)",
    kind: "Cookies and device data",
    set: "Google",
    purpose: "Checks that a sign-in comes from a person, not a bot. It loads only when a sign-in form is open.",
    lasts: "Up to 6 months (Google's own periods)",
  },
];

export const OPTIONAL_ITEMS: StoredItem[] = [
  {
    name: "Google Maps embed (NID, AEC and other Google cookies)",
    kind: "Cookies",
    set: "Google",
    purpose: "Shows the Google map on the About page. Google may use these cookies for its own purposes.",
    lasts: "Up to 13 months (Google's own periods)",
  },
  {
    name: "TikTok video player (TikTok cookies)",
    kind: "Cookies and device data",
    set: "TikTok",
    purpose: "Plays a TikTok video on the home page when the mall shows one there. TikTok may use this data for its own purposes.",
    lasts: "TikTok's own periods (see tiktok.com/legal)",
  },
];

/* ---------- the documents ---------- */

export function legalDocs(c: Contact): Record<LegalDoc["slug"], LegalDoc> {
  const reach = c.email ? `email ${c.email}` : "contact the mall office";
  const office = `${c.name}, ${c.address}`;

  const privacy: LegalDoc = {
    slug: "privacy",
    title: "Privacy Policy",
    summary: `How ${c.name} collects, uses, keeps and protects your personal data on this website, and how to use your rights.`,
    sections: [
      {
        id: "who",
        title: "Who we are",
        body: [
          `This website is run by ${office} ("we", "us"). We decide why and how your personal data is used, so we are its controller (in the Philippines, its personal information controller).`,
          `For any privacy question or request, ${reach}. Please write "Privacy request" in the subject.`,
          "This policy follows the Philippine Data Privacy Act of 2012 (Republic Act 10173). Where the EU General Data Protection Regulation (GDPR) applies to you, for example when you use the site from the European Union, you also have the rights it gives.",
        ],
      },
      {
        id: "collect",
        title: "What we collect",
        body: [
          "We collect only what each part of the site needs:",
          [
            "Account: your name, email address, password (stored only as a one-way hash), role, and optional photo, phone number and bio. With Google sign-in we receive your name, email and photo from Google, never your Google password.",
            "Tenant applications and leases: business name, company details, business address, the documents you upload (such as permits and IDs), the units you rent, contracts, bills, payment records, payment slips and reference numbers.",
            "Shops: shop details, products, promos and opening hours that tenants publish.",
            "Orders and reservations: what you order or reserve, the shop or unit, and the status.",
            "Messages and feedback: chats with shops and the mall office, reviews, complaints, event inquiries, lost and found reports, and the files you attach.",
            "Notices: in-app notifications and the emails we send you, and your notification settings.",
            "Agreement and consent: when you agreed to these terms and which version, and your cookie choice.",
            "Security and logs: sign-in times, the action log staff work is recorded in, and the technical data every web request carries (IP address, browser, time), which our hosting provider keeps in its logs.",
          ],
          "We don't collect card numbers or e-wallet passwords. Payments are made through GCash, Maya, bank transfer or at the office, and you only upload a slip or type a reference number.",
          "We don't use analytics, advertising trackers or profiling, and we don't sell your data.",
        ],
      },
      {
        id: "use",
        title: "How we use it, and why we may",
        body: [
          {
            table: {
              head: ["What we do", "Legal basis"],
              rows: [
                ["Create and run your account, sign you in, keep the site secure", "Contract (you asked for an account); legitimate interest in security"],
                ["Review tenant applications and documents, manage leases, bills and payments", "Contract, and steps you asked for before one"],
                ["Send receipts, bill reminders, reservation and lease notices", "Contract"],
                ["Show shops, products, reviews and promos you publish", "Contract; your choice to publish"],
                ["Answer messages, complaints, inquiries and lost and found reports", "Contract or legitimate interest in running the mall"],
                ["Keep billing and tax records", "Legal obligation"],
                ["Record staff actions in the action log", "Legitimate interest in accountability and fraud prevention"],
                ["Load Google Maps on the About page and TikTok videos on the home page", "Your consent (cookie settings)"],
              ],
            },
          },
          "Where we rely on legitimate interest, we have weighed it against your rights; you may object at any time (see Your rights).",
        ],
      },
      {
        id: "share",
        title: "Who sees your data",
        body: [
          "Inside the mall, staff see only the sections their role allows. Shops see what you send them (orders, messages, reviews of their shop). Reviews, shop pages and products are public.",
          "We use these service providers, who process data only on our instructions:",
          [
            "Supabase: database, Google sign-in and file storage.",
            "Vercel: website hosting (servers in Singapore) and request logs.",
            "Cloudinary: storing and resizing uploaded pictures and files.",
            "Google: Gmail for sending our emails, Google sign-in, reCAPTCHA on sign-in forms, and the Google Maps embed (only with your consent).",
            "TikTok: the player for TikTok videos on the home page (only with your consent).",
            "Esri and OpenStreetMap: map tiles on the mall map. They receive your IP address to send the tiles but set no cookies.",
          ],
          "Some of these providers store data outside the Philippines and the EU (for example in Singapore and the United States). Where the GDPR applies, such transfers rely on adequacy decisions or the European Commission's Standard Contractual Clauses.",
          "We give data to authorities only when the law requires it.",
        ],
      },
      {
        id: "retention",
        title: "How long we keep it",
        body: [
          {
            table: {
              head: ["Data", "Kept for"],
              rows: [
                ["Sign-in session", "8 hours, or until you sign out"],
                ["Account, profile, shop, messages, reviews, notices", "While your account is open; deleted when you delete it"],
                ["Tenant documents and applications", "While the application or lease is active; deleted with the account"],
                ["Bills, payments and contracts", "While the lease runs, and after it ends for as long as tax and accounting law requires"],
                ["Action log of staff work (may name the people involved)", "Kept to account for changes, also after an account is deleted"],
                ["Hosting request logs", "As set by Vercel, typically days to weeks"],
                ["Backups", "Overwritten by our database provider on its own schedule"],
                ["Cookie choice", "6 months"],
              ],
            },
          },
          "Deleting an account removes the account and what belongs to it, as described above. Copies in backups disappear when the backups are overwritten.",
        ],
      },
      {
        id: "rights",
        title: "Your rights",
        body: [
          "You have the right to:",
          [
            "Be informed about how your data is used (this policy).",
            "Access your data and get a copy of it.",
            "Correct data that is wrong or incomplete. Most of it you can change yourself in your profile and settings.",
            "Erasure: delete your account and its data. Customers and tenants can do this themselves under Settings, Delete account. Staff accounts are removed by the mall office.",
            "Object to processing based on legitimate interest, and to direct marketing (we don't do any).",
            "Restrict processing while a complaint is being checked.",
            "Data portability: receive data you gave us in a common, machine-readable format.",
            "Withdraw consent at any time, for example by changing your cookie settings. This doesn't affect what happened before.",
            "Complain to a regulator: in the Philippines, the National Privacy Commission (privacy.gov.ph); in the EU, the data protection authority where you live or work.",
          ],
          `To use a right, ${reach}. We may ask you to confirm it's really you. We answer within 30 days, free of charge, unless a request is plainly unfounded or excessive. If we can't do what you ask, for example because the law requires us to keep billing records, we tell you why.`,
        ],
      },
      {
        id: "security",
        title: "How we protect it",
        body: [
          "Passwords are stored only as hashes. Connections use HTTPS. Staff access is limited by role and recorded in an action log. Sign-in forms are protected against bots.",
          "If a breach affects your data and is likely to put you at risk, we tell you and the National Privacy Commission (and, where the GDPR applies, the EU authority) within 72 hours of learning about it.",
        ],
      },
      {
        id: "children",
        title: "Children",
        body: ["Accounts are for people aged 18 or over. If you believe a child has given us personal data, contact us and we will delete it."],
      },
      {
        id: "changes",
        title: "Changes to this policy",
        body: [
          "When we change this policy in a way that matters, we update the date below and ask you to agree again the next time you sign in.",
        ],
      },
    ],
  };

  const terms: LegalDoc = {
    slug: "terms",
    title: "Terms of Use",
    summary: `The rules for using the ${c.name} website as a visitor, customer, tenant or staff member.`,
    sections: [
      {
        id: "agree",
        title: "Agreeing to these terms",
        body: [
          `These terms apply to the ${c.name} website, run by ${office}. You agree to them, and to our Privacy Policy, when you sign up or sign in. If you don't agree, please don't create an account; you can still browse public pages.`,
        ],
      },
      {
        id: "accounts",
        title: "Your account",
        body: [
          [
            "You must be 18 or over and give true details.",
            "Keep your password to yourself. You are responsible for what is done with your account.",
            "Tell us at once if you think someone else has used it.",
            "We may suspend or close an account that breaks these terms, puts others at risk, or is used for fraud.",
          ],
        ],
      },
      {
        id: "tenants",
        title: "Tenants",
        body: [
          [
            "An application is accepted first; the account is verified only after the required documents are checked.",
            "Reserving a unit needs approval from the mall office. Leases, rent, due dates and penalties are governed by your signed contract, which wins if it differs from this website.",
            "Bills shown on the site are a convenience. A payment counts once the office records it or approves your slip.",
            "You are responsible for what your shop publishes: products, prices, promos and replies. They must be true and lawful.",
          ],
        ],
      },
      {
        id: "customers",
        title: "Customers, orders and reservations",
        body: [
          "Orders are between you and the shop. The shop sets its prices, stock and pickup rules. The mall helps if something goes wrong but is not the seller.",
        ],
      },
      {
        id: "conduct",
        title: "What you may not do",
        body: [
          [
            "Post anything unlawful, false, hateful, harassing or that breaks someone else's rights.",
            "Upload malware, or try to get into accounts or parts of the site you are not allowed to use.",
            "Scrape the site, overload it, or get around its security, including the bot check.",
            "Write fake reviews or reviews of shops you haven't dealt with.",
          ],
          "We may remove content and limit commenting for accounts that break these rules.",
        ],
      },
      {
        id: "content",
        title: "Content you post",
        body: [
          "You keep ownership of what you upload. You give us permission to store it and show it on the site for as long as it is published, only to run the mall's services.",
        ],
      },
      {
        id: "liability",
        title: "Availability and liability",
        body: [
          "We work to keep the site running and correct but can't promise it is always available or error-free. Nothing in these terms limits rights you have under consumer protection law (such as the Consumer Act of the Philippines, Republic Act 7394) or liability that the law doesn't allow to be limited.",
        ],
      },
      {
        id: "end",
        title: "Ending your account",
        body: [
          "You can delete your account at any time under Settings, Delete account. Records the law requires us to keep, such as billing records, stay for the period described in the Privacy Policy.",
        ],
      },
      {
        id: "law",
        title: "Law and changes",
        body: [
          "These terms are governed by the laws of the Philippines. If we change them in a way that matters, we ask you to agree again the next time you sign in.",
          `Questions? ${reach[0].toUpperCase()}${reach.slice(1)}.`,
        ],
      },
    ],
  };

  const cookies: LegalDoc = {
    slug: "cookies",
    title: "Cookie Policy",
    summary: "Every cookie and item of browser storage this website uses, why, for how long, and how to choose.",
    sections: [
      {
        id: "what",
        title: "What cookies and browser storage are",
        body: [
          "Cookies are small files a website saves in your browser. Local and session storage work similarly but stay on your device and are not sent with every request. The EU ePrivacy rules and the GDPR treat them the same way: anything that isn't strictly needed for what you asked for needs your consent first.",
          "We have no analytics or advertising cookies. The lists below are complete.",
        ],
      },
      {
        id: "necessary",
        title: "Strictly necessary",
        body: [
          "These make the site work as you asked: signing in, remembering your choices. They are always on and need no consent.",
          { table: { head: ["Name", "Type", "Set by", "Purpose", "Lasts"], rows: NECESSARY_ITEMS.map((i) => [i.name, i.kind, i.set, i.purpose, i.lasts]) } },
        ],
      },
      {
        id: "security",
        title: "Security (sign-in forms only)",
        body: [
          "Google reCAPTCHA protects sign-in forms from bots and password guessing. It loads only when you open a sign-in form, never while you just browse. Because signing in can't work safely without it, it is not part of the optional choices; if you don't want it, you can browse the public pages without signing in.",
          { table: { head: ["Name", "Type", "Set by", "Purpose", "Lasts"], rows: SECURITY_ITEMS.map((i) => [i.name, i.kind, i.set, i.purpose, i.lasts]) } },
          "Google processes this data under its own Privacy Policy (policies.google.com/privacy).",
        ],
      },
      {
        id: "optional",
        title: "Third-party content (optional)",
        body: [
          "These load only if you accept them. Until then, the page shows a button in place of the Google map or the TikTok video.",
          { table: { head: ["Name", "Type", "Set by", "Purpose", "Lasts"], rows: OPTIONAL_ITEMS.map((i) => [i.name, i.kind, i.set, i.purpose, i.lasts]) } },
        ],
      },
      {
        id: "no-cookies",
        title: "Services that set no cookies",
        body: [
          "The mall map loads tiles from Esri (satellite) and OpenStreetMap (street map), and pictures come from Cloudinary. They receive your IP address to send the files, like any website you load, but set no cookies. Fonts are served by us, not by Google.",
        ],
      },
      {
        id: "choose",
        title: "Your choice, and changing it",
        body: [
          "On your first visit we ask with equal buttons to accept or reject optional cookies, or choose in settings. Rejecting is as easy as accepting, and nothing optional loads before you choose.",
          "You can change your choice at any time with Cookie settings at the bottom of every page. Withdrawing consent removes what we can remove; cookies Google already set can be deleted in your browser settings.",
          "We ask again after 6 months, or sooner if this policy changes.",
        ],
      },
      {
        id: "contact",
        title: "Questions",
        body: [`${reach[0].toUpperCase()}${reach.slice(1)}. See also our Privacy Policy for how we use personal data.`],
      },
    ],
  };

  return { privacy, terms, cookies };
}

export const LEGAL_LINKS = [
  { href: "/privacy", label: "Privacy Policy" },
  { href: "/terms", label: "Terms of Use" },
  { href: "/cookies", label: "Cookie Policy" },
];
