import type Ionicons from "@react-native-vector-icons/ionicons";
import type { ComponentProps } from "react";
import { View } from "react-native";
import { native } from "../../lib/native/native";
import { NativeSymbol } from "../native/native-symbol";

type TemplateSymbol = { ios: string; android: ComponentProps<typeof Ionicons>["name"] };

const SYMBOLS: Record<string, TemplateSymbol> = {
  "BOT-001": { ios: "person", android: "person-outline" },
  "BOT-002": { ios: "folder", android: "folder-outline" },
  "BOT-003": { ios: "magnifyingglass", android: "search-outline" },
  "BOT-004": { ios: "briefcase", android: "briefcase-outline" },
  "BOT-005": { ios: "chevron.left.forwardslash.chevron.right", android: "code-slash-outline" },
  "BOT-006": { ios: "rectangle.3.group", android: "grid-outline" },
  "BOT-007": { ios: "checklist", android: "list-outline" },
  "BOT-008": { ios: "doc.text", android: "document-text-outline" },
};

/** The mark for bot templates as a whole. */
export const BOT_TEMPLATES_SYMBOL: TemplateSymbol = {
  ios: "square.grid.2x2",
  android: "grid-outline",
};

/** A template's mark in a rounded tile; unknown templates share the templates mark. */
export function BotTemplateIcon({ id, size = 32 }: { id?: string; size?: number }) {
  const symbol = (id && SYMBOLS[id]) || BOT_TEMPLATES_SYMBOL;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.3,
        borderCurve: "continuous",
        backgroundColor: native.fillPressed,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <NativeSymbol {...symbol} size={Math.round(size * 0.5)} color={native.label} />
    </View>
  );
}
