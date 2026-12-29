import { parseFeedPostId } from "@diskari/core";
import AsyncStorage from "@react-native-async-storage/async-storage";

const key = "diskari-shared-post";

export async function readAuthSharedPost() {
  return parseFeedPostId(await AsyncStorage.getItem(key));
}

export async function storeAuthSharedPost(postId?: string) {
  if (postId) await AsyncStorage.setItem(key, postId);
  else await AsyncStorage.removeItem(key);
}
