/** Sign-in limits and messages. Safe to import from client and server code. */

export const LOGIN_WINDOW_MINUTES = 15;

/** Wrong tries allowed within the window before sign-in pauses. */
export const LOGIN_LIMITS = {
  /** One email from one network address. */
  emailAndAddress: 5,
  /** One email from anywhere, against guessing from many addresses. */
  email: 20,
  /** Everything refused from one address. A mall office may share one. */
  address: 30,
};

/** Wrong password reset codes. Fewer from anywhere: the code is only 6 digits. */
export const CODE_LIMITS = { emailAndAddress: 5, email: 10, address: 30 };

/** Requests for a reset code, so nobody's inbox can be flooded. */
export const SEND_LIMITS = { emailAndAddress: 3, email: 5, address: 30 };

/** "Is this email free?" on public forms. Counted apart from sign-in tries. */
export const CHECK_LIMITS = { emailAndAddress: 10, email: 30, address: 40 };

export const tooManyChecks = (minutes: number) =>
  `Too many email checks. Please wait ${minutes} minute${minutes === 1 ? "" : "s"} and try again.`;

const minutesText = (minutes: number) => `${minutes} minute${minutes === 1 ? "" : "s"}`;

export const tooManyCodes = (minutes: number) =>
  `Too many wrong codes. Please wait ${minutesText(minutes)}, then ask for a new code.`;

export const tooManyRequests = (minutes: number) =>
  `Too many code requests. Please wait ${minutesText(minutes)} and try again.`;

export const tooManyTries = (minutes: number) =>
  `Too many sign-in attempts. Please wait ${minutesText(minutes)} and try again.`;

export const CAPTCHA_MESSAGES = {
  missing: "Please tick \"I'm not a robot\" first.",
  failed: "The robot check expired or didn't pass. Please tick the box again.",
  unreachable: "Couldn't check \"I'm not a robot\". Please try again.",
  notSetUp: "Sign-in is not set up yet. Please contact the mall office.",
};
