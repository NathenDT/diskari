import { useLocalSearchParams } from "expo-router";
import { AuthScreen } from "../src/auth-screen";

export default function SignIn() {
  const { confirmation } = useLocalSearchParams<{ confirmation?: string }>();
  return <AuthScreen mode="sign-in" confirmationFailed={confirmation === "failed"} />;
}
