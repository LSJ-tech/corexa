import { StyleSheet, Text, View } from 'react-native';

/** Esqueleto: la app de socios está fuera del MVP (CLAUDE.md, sección 19). */
export default function Inicio() {
  return (
    <View style={estilos.contenedor}>
      <Text>COREXA Socios</Text>
    </View>
  );
}

const estilos = StyleSheet.create({
  contenedor: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
