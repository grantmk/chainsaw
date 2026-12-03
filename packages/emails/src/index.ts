import { render } from "@react-email/render";
import { createElement } from "react";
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

export async function renderEmail(message: EmailMessage): Promise<RenderedEmail> {
  switch (message.template) {
    case "otp": {
      const element = createElement(OtpEmail, message.props);
      return {
        subject: otpSubject(message.props),
        html: await render(element),
        text: await render(element, { plainText: true }),
      };
    }
  }
}

export type { OtpEmailProps };
