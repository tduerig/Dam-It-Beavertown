import React from 'react';
import { View, Text, StyleSheet } from 'react-native';

export default function BestiaryStudioNativeStub() {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>Bestiary Studio</Text>
      <Text style={styles.body}>
        Open /bestiary-studio on web to inspect isolated 3D species portraits and field guide notes.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0f172a',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  title: {
    color: '#f8fafc',
    fontSize: 22,
    fontWeight: '700',
    marginBottom: 8,
  },
  body: {
    color: '#94a3b8',
    fontSize: 14,
    textAlign: 'center',
  },
});
