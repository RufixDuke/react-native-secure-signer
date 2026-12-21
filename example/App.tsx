import { p256 } from '@noble/curves/nist.js';
import { useState } from 'react';
import { Button, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import * as SecureSigner from 'react-native-secure-signer';

const ALIASES = ['example.one', 'example.two'];

const toBytes = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

/** What a server would do, here in JavaScript. */
function verify(publicKey: string, payload: string, signature: string): boolean {
  const spki = toBytes(publicKey);
  // The last 65 bytes of a P-256 SPKI are the raw point.
  const point = spki.slice(-65);
  return p256.verify(toBytes(signature), new TextEncoder().encode(payload), point, {
    format: 'der',
    // Secure hardware doesn't normalise signatures to low S, and servers don't ask for it.
    lowS: false,
  });
}

export default function App() {
  const [alias, setAlias] = useState(ALIASES[0]);
  const [publicKeys, setPublicKeys] = useState<Record<string, string>>({});
  const [message, setMessage] = useState('Send 50 to Ada');
  const [allowDevicePasscode, setAllowDevicePasscode] = useState(false);
  const [log, setLog] = useState<string[]>([]);

  const run = (name: string, action: () => unknown) => async () => {
    let result: string;
    try {
      result = String((await action()) ?? 'done');
    } catch (error) {
      result =
        error instanceof SecureSigner.SecureSignerError
          ? `${error.code}: ${error.message}`
          : String(error);
    }
    setLog((lines) => [`${name}: ${result}`, ...lines]);
  };

  const createKey = async () => {
    const publicKey = await SecureSigner.createKey(alias, { allowDevicePasscode });
    setPublicKeys((keys) => ({ ...keys, [alias]: publicKey }));
    return publicKey;
  };

  const sign = async () => {
    const signature = await SecureSigner.sign(alias, message, {
      promptTitle: `Approve: ${message}`,
      promptSubtitle: alias,
    });
    const publicKey = publicKeys[alias];
    if (!publicKey) return `${signature}\n(create a key in this session to verify it)`;
    return `${signature}\nverified: ${verify(publicKey, message, signature)}`;
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Secure Signer</Text>
      <Text>Supported: {String(SecureSigner.isSupported())}</Text>
      <Text>Available: {String(SecureSigner.isAvailable({ allowDevicePasscode }))}</Text>

      <View style={styles.row}>
        <Text>Allow device passcode</Text>
        <Switch value={allowDevicePasscode} onValueChange={setAllowDevicePasscode} />
      </View>
      <View style={styles.row}>
        {ALIASES.map((name) => (
          <Button
            key={name}
            title={name === alias ? `[${name}]` : name}
            onPress={() => setAlias(name)}
          />
        ))}
      </View>
      <TextInput style={styles.input} value={message} onChangeText={setMessage} />

      <Button title="Create key" onPress={run('createKey', createKey)} />
      <Button title="Has key?" onPress={run('hasKey', () => SecureSigner.hasKey(alias))} />
      <Button title="Sign and verify" onPress={run('sign', sign)} />
      <Button title="Delete key" onPress={run('deleteKey', () => SecureSigner.deleteKey(alias))} />

      {log.map((line, index) => (
        <Text key={log.length - index} selectable style={styles.log}>
          {line}
        </Text>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fff' },
  content: { padding: 24, paddingTop: 72, gap: 12 },
  title: { fontSize: 28, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  input: { borderWidth: 1, borderColor: '#999', borderRadius: 6, padding: 12 },
  log: { fontFamily: 'Courier', fontSize: 12 },
});
