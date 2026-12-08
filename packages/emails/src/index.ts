import { render } from "@react-email/render";
import { createElement, type ReactElement } from "react";
import { OtpEmail, otpSubject, type OtpEmailProps } from "./templates/otp.tsx";

/** Every email template, keyed by name. Add new templates here. */
export interface EmailTemplates {
  otp: OtpEmailProps;
}
export type EmailTemplateName = keyof EmailTemplates;

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

/** A template name plus its props; this is what email jobs carry. */
export type EmailMessage = {
  [K in EmailTemplateName]: { template: K; props: EmailTemplates[K] };
}[EmailTemplateName];

/** One entry per template: its subject line and React element. */
const templates: {
  [K in EmailTemplateName]: (props: EmailTemplates[K]) => {
    subject: string;
    element: ReactElement;
  };
} = {
  otp: (props) => ({ subject: otpSubject(props), element: createElement(OtpEmail, props) }),
};

function build<K extends EmailTemplateName>(message: { template: K; props: EmailTemplates[K] }) {
  return templates[message.template](message.props);
}

export async function renderEmail(message: EmailMessage): Promise<RenderedEmail> {
  const { subject, element } = build(message);
  return {
    subject,
    html: await render(element),
    text: await render(element, { plainText: true }),
  };
}

export type { OtpEmailProps };
