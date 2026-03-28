import { StatusBar } from "expo-status-bar";
import { useState, useEffect, useCallback } from "react";
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  TextInput,
  ScrollView,
  Image,
  Alert,
  ActivityIndicator,
  Platform,
} from "react-native";
import * as WebBrowser from "expo-web-browser";
import * as ImagePicker from "expo-image-picker";
import * as Linking from "expo-linking";
import { Ionicons } from "@expo/vector-icons";

// -------- CONFIG --------
const API_URL = "https://app-jtkyphrw.fly.dev";

type PlatformKey = "twitter" | "facebook" | "instagram" | "youtube";

interface ConnectionStatus {
  twitter: boolean;
  facebook: boolean;
  youtube: boolean;
  instagram: boolean;
}

interface PostResult {
  success: boolean;
  error?: string;
}

// Generate or retrieve a persistent session ID
function getSessionId(): string {
  // In a real app you'd use AsyncStorage; for simplicity we use a fixed id per app launch
  return "postit-" + Math.random().toString(36).substring(2, 10);
}

const SESSION_ID = getSessionId();

const PLATFORMS: {
  key: PlatformKey;
  label: string;
  color: string;
  icon: keyof typeof Ionicons.glyphMap;
}[] = [
  { key: "twitter", label: "Twitter / X", color: "#1DA1F2", icon: "logo-twitter" },
  { key: "facebook", label: "Facebook", color: "#1877F2", icon: "logo-facebook" },
  { key: "instagram", label: "Instagram", color: "#E4405F", icon: "logo-instagram" },
  { key: "youtube", label: "YouTube", color: "#FF0000", icon: "logo-youtube" },
];

export default function App() {
  const [connected, setConnected] = useState<ConnectionStatus>({
    twitter: false,
    facebook: false,
    youtube: false,
    instagram: false,
  });
  const [text, setText] = useState("");
  const [media, setMedia] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const [posting, setPosting] = useState(false);
  const [results, setResults] = useState<Record<string, PostResult> | null>(null);
  const [selectedPlatforms, setSelectedPlatforms] = useState<Set<PlatformKey>>(new Set());

  const fetchStatus = useCallback(async () => {
    try {
      const resp = await fetch(`${API_URL}/api/session/status?session_id=${SESSION_ID}`);
      const data = await resp.json();
      setConnected(data);
    } catch {
      // server not reachable
    }
  }, []);

  useEffect(() => {
    fetchStatus();
  }, [fetchStatus]);

  // Auto-select connected platforms
  useEffect(() => {
    setSelectedPlatforms((prev) => {
      const next = new Set(prev);
      for (const p of PLATFORMS) {
        if (connected[p.key]) {
          next.add(p.key);
        } else {
          next.delete(p.key);
        }
      }
      return next;
    });
  }, [connected]);

  // Handle deep link callback from OAuth
  useEffect(() => {
    const handleUrl = (event: { url: string }) => {
      const parsed = Linking.parse(event.url);
      if (parsed.queryParams?.auth) {
        fetchStatus();
      }
    };

    const subscription = Linking.addEventListener("url", handleUrl);
    return () => subscription.remove();
  }, [fetchStatus]);

  const handleConnect = async (platform: PlatformKey) => {
    const redirectUrl = Linking.createURL("/");
    const authUrl = `${API_URL}/api/auth/${platform}?session_id=${SESSION_ID}&redirect_to=${encodeURIComponent(redirectUrl)}`;
    try {
      const result = await WebBrowser.openAuthSessionAsync(
        authUrl,
        redirectUrl,
        { showInRecents: true }
      );
      if (result.type === "success" || result.type === "dismiss") {
        // Re-fetch status after browser closes
        await fetchStatus();
      }
    } catch (err) {
      Alert.alert("Error", "Failed to open authentication page");
    }
  };

  const handleDisconnect = async (platform: PlatformKey) => {
    try {
      await fetch(
        `${API_URL}/api/auth/disconnect?session_id=${SESSION_ID}&platform=${platform}`,
        { method: "POST" }
      );
      setConnected((prev) => ({ ...prev, [platform]: false }));
      setSelectedPlatforms((prev) => {
        const next = new Set(prev);
        next.delete(platform);
        return next;
      });
    } catch {
      // ignore
    }
  };

  const pickMedia = async () => {
    const permResult = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permResult.granted) {
      Alert.alert("Permission needed", "Please allow access to your media library");
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.All,
      allowsEditing: false,
      quality: 0.8,
    });

    if (!result.canceled && result.assets[0]) {
      setMedia(result.assets[0]);
    }
  };

  const clearMedia = () => {
    setMedia(null);
  };

  const togglePlatform = (platform: PlatformKey) => {
    if (!connected[platform]) return;
    setSelectedPlatforms((prev) => {
      const next = new Set(prev);
      if (next.has(platform)) {
        next.delete(platform);
      } else {
        next.add(platform);
      }
      return next;
    });
  };

  const handlePost = async () => {
    if (!text && !media) {
      Alert.alert("Empty post", "Please add some text or media");
      return;
    }
    if (selectedPlatforms.size === 0) {
      Alert.alert("No platforms", "Please select at least one platform to post to");
      return;
    }

    setPosting(true);
    setResults(null);

    const formData = new FormData();
    formData.append("session_id", SESSION_ID);
    formData.append("text", text);
    formData.append("platforms", Array.from(selectedPlatforms).join(","));

    if (media) {
      const ext = media.uri.split(".").pop() || "jpg";
      const mimeType = media.type === "video" ? `video/${ext}` : `image/${ext}`;
      formData.append("media", {
        uri: media.uri,
        name: `upload.${ext}`,
        type: mimeType,
      } as unknown as Blob);
    }

    try {
      const resp = await fetch(`${API_URL}/api/post`, {
        method: "POST",
        body: formData,
        headers: {
          "Content-Type": "multipart/form-data",
        },
      });
      const data = await resp.json();
      setResults(data.results);
    } catch {
      Alert.alert("Error", "Failed to post. Please check your connection.");
    } finally {
      setPosting(false);
    }
  };

  const connectedCount = Object.values(connected).filter(Boolean).length;

  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.headerIcon}>
            <Ionicons name="send" size={24} color="#fff" />
          </View>
          <View>
            <Text style={styles.headerTitle}>Post It</Text>
            <Text style={styles.headerSub}>Post everywhere at once</Text>
          </View>
          <Text style={styles.connectedBadge}>{connectedCount}/4</Text>
        </View>

        {/* Connect Accounts */}
        <Text style={styles.sectionTitle}>CONNECT YOUR ACCOUNTS</Text>
        <View style={styles.platformGrid}>
          {PLATFORMS.map((p) => {
            const isConnected = connected[p.key];
            return (
              <View
                key={p.key}
                style={[
                  styles.platformCard,
                  isConnected && styles.platformCardConnected,
                ]}
              >
                <View style={[styles.platformIcon, { backgroundColor: p.color }]}>
                  <Ionicons name={p.icon} size={22} color="#fff" />
                </View>
                <View style={styles.platformInfo}>
                  <Text style={styles.platformLabel}>{p.label}</Text>
                  <Text
                    style={[
                      styles.platformStatus,
                      isConnected && styles.platformStatusConnected,
                    ]}
                  >
                    {isConnected ? "Connected" : "Not connected"}
                  </Text>
                </View>
                {isConnected ? (
                  <TouchableOpacity
                    onPress={() => handleDisconnect(p.key)}
                    style={styles.disconnectBtn}
                  >
                    <Ionicons name="log-out-outline" size={18} color="#ef4444" />
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity
                    onPress={() => handleConnect(p.key)}
                    style={[styles.connectBtn, { backgroundColor: p.color }]}
                  >
                    <Text style={styles.connectBtnText}>Connect</Text>
                  </TouchableOpacity>
                )}
                {isConnected && <View style={styles.connectedDot} />}
              </View>
            );
          })}
        </View>

        {/* Compose */}
        <Text style={styles.sectionTitle}>COMPOSE YOUR POST</Text>
        <View style={styles.composeCard}>
          <TextInput
            style={styles.textInput}
            value={text}
            onChangeText={setText}
            placeholder="What's on your mind? Write your post here..."
            placeholderTextColor="#52525b"
            multiline
            textAlignVertical="top"
          />

          {/* Media Preview */}
          {media && (
            <View style={styles.mediaPreviewContainer}>
              {media.type === "video" ? (
                <View style={styles.videoPlaceholder}>
                  <Ionicons name="videocam" size={32} color="#a1a1aa" />
                  <Text style={styles.videoText}>Video selected</Text>
                </View>
              ) : (
                <Image source={{ uri: media.uri }} style={styles.mediaPreview} />
              )}
              <TouchableOpacity onPress={clearMedia} style={styles.clearMediaBtn}>
                <Ionicons name="close" size={16} color="#fff" />
              </TouchableOpacity>
            </View>
          )}

          {/* Bottom toolbar */}
          <View style={styles.toolbar}>
            <TouchableOpacity onPress={pickMedia} style={styles.uploadBtn}>
              <Ionicons name="cloud-upload-outline" size={18} color="#a1a1aa" />
              <Text style={styles.uploadBtnText}>Upload Media</Text>
            </TouchableOpacity>
            <Text style={styles.charCount}>{text.length} chars</Text>
          </View>
        </View>

        {/* Platform Selection */}
        {connectedCount > 0 && (
          <>
            <Text style={styles.sectionTitle}>POST TO</Text>
            <View style={styles.selectionRow}>
              {PLATFORMS.map((p) => {
                if (!connected[p.key]) return null;
                const isSelected = selectedPlatforms.has(p.key);
                return (
                  <TouchableOpacity
                    key={p.key}
                    onPress={() => togglePlatform(p.key)}
                    style={[
                      styles.selectionChip,
                      isSelected && { backgroundColor: p.color, borderColor: p.color },
                    ]}
                  >
                    <Ionicons
                      name={p.icon}
                      size={16}
                      color={isSelected ? "#fff" : "#a1a1aa"}
                    />
                    <Text
                      style={[
                        styles.selectionChipText,
                        isSelected && { color: "#fff" },
                      ]}
                    >
                      {p.label}
                    </Text>
                    {isSelected && (
                      <Ionicons name="checkmark-circle" size={14} color="#fff" />
                    )}
                  </TouchableOpacity>
                );
              })}
            </View>
          </>
        )}

        {/* Post Button */}
        <TouchableOpacity
          onPress={handlePost}
          disabled={posting || (!text && !media) || selectedPlatforms.size === 0}
          style={[
            styles.postBtn,
            (posting || (!text && !media) || selectedPlatforms.size === 0) &&
              styles.postBtnDisabled,
          ]}
        >
          {posting ? (
            <ActivityIndicator color="#fff" size="small" />
          ) : (
            <>
              <Ionicons name="send" size={20} color="#fff" />
              <Text style={styles.postBtnText}>
                Post to {selectedPlatforms.size} Platform
                {selectedPlatforms.size !== 1 ? "s" : ""}
              </Text>
            </>
          )}
        </TouchableOpacity>

        {/* Results */}
        {results && (
          <>
            <Text style={styles.sectionTitle}>RESULTS</Text>
            {Object.entries(results).map(([platform, result]) => {
              const pConfig = PLATFORMS.find((p) => p.key === platform);
              return (
                <View
                  key={platform}
                  style={[
                    styles.resultCard,
                    result.success
                      ? styles.resultCardSuccess
                      : styles.resultCardError,
                  ]}
                >
                  <Ionicons
                    name={pConfig?.icon || "send"}
                    size={20}
                    color="#a1a1aa"
                  />
                  <View style={styles.resultInfo}>
                    <Text style={styles.resultLabel}>
                      {pConfig?.label || platform}
                    </Text>
                    {result.error && (
                      <Text style={styles.resultError}>{result.error}</Text>
                    )}
                  </View>
                  <Ionicons
                    name={result.success ? "checkmark-circle" : "close-circle"}
                    size={22}
                    color={result.success ? "#22c55e" : "#ef4444"}
                  />
                </View>
              );
            })}
          </>
        )}

        {/* Footer */}
        <View style={styles.footer}>
          <Text style={styles.footerText}>
            Post It — Post to all your social media accounts from one place.
          </Text>
          <Text style={styles.footerText}>
            Configure API keys for each platform to enable posting.
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#09090b",
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingBottom: 40,
  },

  // Header
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingTop: Platform.OS === "android" ? 48 : 56,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: "#27272a",
  },
  headerIcon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: "#6366f1",
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  headerTitle: {
    fontSize: 22,
    fontWeight: "700",
    color: "#fafafa",
    letterSpacing: -0.5,
  },
  headerSub: {
    fontSize: 12,
    color: "#71717a",
  },
  connectedBadge: {
    marginLeft: "auto",
    fontSize: 13,
    color: "#71717a",
  },

  // Section
  sectionTitle: {
    fontSize: 11,
    fontWeight: "600",
    color: "#71717a",
    letterSpacing: 1.2,
    marginTop: 24,
    marginBottom: 12,
  },

  // Platform Cards
  platformGrid: {
    gap: 10,
  },
  platformCard: {
    flexDirection: "row",
    alignItems: "center",
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#27272a",
    backgroundColor: "#18181b",
  },
  platformCardConnected: {
    borderColor: "rgba(34, 197, 94, 0.3)",
  },
  platformIcon: {
    width: 40,
    height: 40,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  platformInfo: {
    flex: 1,
  },
  platformLabel: {
    fontSize: 14,
    fontWeight: "600",
    color: "#fafafa",
  },
  platformStatus: {
    fontSize: 12,
    color: "#71717a",
    marginTop: 2,
  },
  platformStatusConnected: {
    color: "#4ade80",
  },
  connectBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
  },
  connectBtnText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#fff",
  },
  disconnectBtn: {
    padding: 8,
    borderRadius: 8,
  },
  connectedDot: {
    position: "absolute",
    top: 8,
    right: 8,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#22c55e",
  },

  // Compose
  composeCard: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#27272a",
    backgroundColor: "#18181b",
    overflow: "hidden",
  },
  textInput: {
    padding: 16,
    color: "#fafafa",
    fontSize: 15,
    minHeight: 120,
  },
  mediaPreviewContainer: {
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  mediaPreview: {
    width: "100%",
    height: 180,
    borderRadius: 10,
    backgroundColor: "#27272a",
  },
  videoPlaceholder: {
    width: "100%",
    height: 120,
    borderRadius: 10,
    backgroundColor: "#27272a",
    alignItems: "center",
    justifyContent: "center",
  },
  videoText: {
    color: "#a1a1aa",
    fontSize: 13,
    marginTop: 6,
  },
  clearMediaBtn: {
    position: "absolute",
    top: 8,
    right: 24,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: "rgba(0,0,0,0.7)",
    alignItems: "center",
    justifyContent: "center",
  },
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderTopWidth: 1,
    borderTopColor: "#27272a",
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  uploadBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#27272a",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  uploadBtnText: {
    fontSize: 13,
    color: "#a1a1aa",
  },
  charCount: {
    fontSize: 12,
    color: "#52525b",
  },

  // Selection
  selectionRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  selectionChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#3f3f46",
    backgroundColor: "#18181b",
  },
  selectionChipText: {
    fontSize: 13,
    fontWeight: "500",
    color: "#a1a1aa",
  },

  // Post Button
  postBtn: {
    marginTop: 20,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    paddingVertical: 16,
    borderRadius: 14,
    backgroundColor: "#6366f1",
  },
  postBtnDisabled: {
    backgroundColor: "#27272a",
    opacity: 0.6,
  },
  postBtnText: {
    fontSize: 17,
    fontWeight: "600",
    color: "#fff",
  },

  // Results
  resultCard: {
    flexDirection: "row",
    alignItems: "center",
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 8,
  },
  resultCardSuccess: {
    borderColor: "rgba(34, 197, 94, 0.3)",
    backgroundColor: "rgba(34, 197, 94, 0.05)",
  },
  resultCardError: {
    borderColor: "rgba(239, 68, 68, 0.3)",
    backgroundColor: "rgba(239, 68, 68, 0.05)",
  },
  resultInfo: {
    flex: 1,
    marginLeft: 10,
  },
  resultLabel: {
    fontSize: 14,
    fontWeight: "500",
    color: "#fafafa",
  },
  resultError: {
    fontSize: 12,
    color: "#ef4444",
    marginTop: 3,
  },

  // Footer
  footer: {
    marginTop: 32,
    paddingTop: 20,
    borderTopWidth: 1,
    borderTopColor: "#27272a",
    alignItems: "center",
    paddingBottom: 20,
  },
  footerText: {
    fontSize: 11,
    color: "#52525b",
    textAlign: "center",
    lineHeight: 18,
  },
});
