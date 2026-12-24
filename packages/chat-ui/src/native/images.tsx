import { FitImage as UntypedFitImage } from "@ronradtke/react-native-markdown-display";
import type { ComponentType } from "react";

import type { ImageProps } from "react-native";
import { Text } from "react-native";
import { markdownImageSource } from "../image-policy";
import { useMarkdownLinkAppOrigin } from "../markdown-link-prompt";
import type { FenceStyles } from "./styles";

// Its declared props extend a type React Native's public API no longer exports.
export const FitImage = UntypedFitImage as ComponentType<ImageProps & { indicator?: boolean }>;

export function RemoteMarkdownImage({
  url,
  alt,
  styles,
}: {
  url: string;
  alt?: string;
  styles: FenceStyles;
}) {
  const uri = markdownImageSource(url, useMarkdownLinkAppOrigin());
  if (!uri) return <Text>{alt ?? ""}</Text>;
  return (
    <FitImage
      indicator
      style={styles.image}
      source={{ uri }}
      accessible={Boolean(alt)}
      accessibilityLabel={alt}
    />
  );
}
