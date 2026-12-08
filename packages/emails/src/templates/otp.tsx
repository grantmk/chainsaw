/** @jsxRuntime automatic */
/** @jsxImportSource react */
// JSX settings live in the file so templates render no matter which tsconfig the runner picks up.
import {
  Body,
  Container,
  Head,
  Heading,
  Html,
  Preview,
  Section,
  Text,
} from "@react-email/components";

export interface OtpEmailProps {
  appName: string;
  code: string;
  purpose: "sign-in" | "email-verification" | "forget-password" | "change-email";
  expiresInMinutes: number;
}

const headings: Record<OtpEmailProps["purpose"], string> = {
  "sign-in": "Your sign-in code",
  "email-verification": "Verify your email",
  "forget-password": "Reset your password",
  "change-email": "Confirm your new email",
};

export function otpSubject({ appName, purpose }: OtpEmailProps): string {
  return `${headings[purpose]} for ${appName}`;
}

export function OtpEmail(props: OtpEmailProps) {
  const { appName, code, purpose, expiresInMinutes } = props;
  return (
    <Html>
      <Head />
      <Preview>{`${code} is your ${appName} code`}</Preview>
      <Body style={{ fontFamily: "system-ui, sans-serif", backgroundColor: "#ffffff" }}>
        <Container style={{ padding: "24px", maxWidth: "480px" }}>
          <Heading as="h1" style={{ fontSize: "20px" }}>
            {headings[purpose]}
          </Heading>
          <Text>Enter this code in {appName}:</Text>
          <Section
            style={{ fontSize: "32px", fontWeight: 700, letterSpacing: "6px", margin: "16px 0" }}
          >
            {code}
          </Section>
          <Text style={{ color: "#666666" }}>
            It expires in {expiresInMinutes} minutes. If you didn&apos;t ask for it, you can ignore
            this email.
          </Text>
        </Container>
      </Body>
    </Html>
  );
}
