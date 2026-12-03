import type { ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { theme } from "@/lib/theme.ts";

export function Screen({ children }: { children: ReactNode }) {
  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.content}>{children}</View>
    </SafeAreaView>
  );
}

export function Title({ children }: { children: ReactNode }) {
  return <Text style={styles.title}>{children}</Text>;
}

export function Body({ children, muted }: { children: ReactNode; muted?: boolean }) {
  return <Text style={[styles.body, muted ? styles.muted : null]}>{children}</Text>;
}

export function Button(props: {
  label: string;
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
  variant?: "primary" | "secondary" | "danger";
  testID?: string;
}) {
  const variant = props.variant ?? "primary";
  const disabled = props.disabled || props.loading;
  return (
    <Pressable
      accessibilityRole="button"
      testID={props.testID}
      onPress={props.onPress}
      disabled={disabled}
      style={[styles.button, styles[variant], disabled ? styles.disabled : null]}
    >
      {props.loading ? (
        <ActivityIndicator color={variant === "secondary" ? theme.text : "#fff"} />
      ) : (
        <Text
          style={[styles.buttonLabel, variant === "secondary" ? null : styles.buttonLabelInverse]}
        >
          {props.label}
        </Text>
      )}
    </Pressable>
  );
}

export function Field(props: TextInputProps & { label: string }) {
  const { label, ...input } = props;
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput placeholderTextColor={theme.muted} style={styles.input} {...input} />
    </View>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  return (
    <Text accessibilityRole="alert" style={styles.error}>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.background },
  content: {
    flex: 1,
    padding: theme.space(6),
    gap: theme.space(4),
    maxWidth: 560,
    width: "100%",
    alignSelf: "center",
  },
  title: { fontSize: 26, fontWeight: "700", color: theme.text },
  body: { fontSize: 16, color: theme.text, lineHeight: 22 },
  muted: { color: theme.muted },
  button: { borderRadius: theme.radius, paddingVertical: theme.space(3.5), alignItems: "center" },
  primary: { backgroundColor: theme.primary },
  secondary: { backgroundColor: "transparent", borderWidth: 1, borderColor: theme.border },
  danger: { backgroundColor: theme.danger },
  disabled: { opacity: 0.5 },
  buttonLabel: { fontSize: 16, fontWeight: "600", color: theme.text },
  buttonLabelInverse: { color: "#fff" },
  field: { gap: theme.space(1.5) },
  label: { fontSize: 14, fontWeight: "600", color: theme.text },
  input: {
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: theme.radius,
    paddingHorizontal: theme.space(3),
    paddingVertical: theme.space(3),
    fontSize: 16,
    color: theme.text,
  },
  error: { color: theme.danger, fontSize: 14 },
});
