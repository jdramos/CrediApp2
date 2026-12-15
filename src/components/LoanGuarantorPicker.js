import React, { useMemo, useState } from "react";
import { View, StyleSheet } from "react-native";
import { Text, TextInput, Chip, HelperText, TouchableRipple } from "react-native-paper";
import { COLORS } from "../theme/colors";
import { RADIUS, SPACING } from "../theme/layout";

const MAX_RESULTS = 8;

const norm = (v) =>
  String(v || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[-\s]+/g, " ")
    .trim()
    .toLowerCase();
const compact = (v) => norm(v).replace(/ /g, "");

// Nombre, cédula o celular: todas las palabras escritas deben aparecer.
export const matchesGuarantor = (c, query) => {
  const words = norm(query).split(" ").filter(Boolean);
  if (!words.length) return true;
  const name = norm(c.customer_name);
  const ids = `${compact(c.identification)} ${compact(c.cellphone)}`;
  return words.every((w) => name.includes(w) || ids.includes(w.replace(/ /g, "")));
};

const detail = (c) =>
  `${c.identification || "Sin cédula registrada"}${c.cellphone ? ` · Cel: ${c.cellphone}` : ""}`;

// Selector de fiadores: buscador + lista de elegidos. Presentacional: el que lo usa
// decide qué hace elegir o quitar (en una solicitud nueva solo cambia la lista;
// al modificar una guardada, se vincula o se quita en el servidor).
//   candidates = [{ id, customer_name, identification, cellphone }]
//   selected   = [{ id, label, detail? }]  (id = id del cliente fiador)
export default function LoanGuarantorPicker({ candidates = [], selected = [], onAdd, onRemove, disabled = false }) {
  const [query, setQuery] = useState("");
  const selectedIds = useMemo(() => new Set(selected.map((s) => String(s.id))), [selected]);
  const results = useMemo(() => {
    const q = query.trim();
    if (!q) return [];
    return candidates.filter((c) => !selectedIds.has(String(c.id)) && matchesGuarantor(c, q)).slice(0, MAX_RESULTS);
  }, [candidates, selectedIds, query]);

  return (
    <View>
      {selected.length > 0 && (
        <View style={styles.chips}>
          {selected.map((s) => (
            <Chip
              key={String(s.id)}
              icon="account-check-outline"
              onClose={disabled ? undefined : () => onRemove?.(s)}
              style={styles.chip}
              textStyle={{ fontSize: 13 }}
            >
              {s.label}
            </Chip>
          ))}
        </View>
      )}

      {candidates.length === 0 ? (
        <HelperText type="info" visible style={{ paddingHorizontal: 0 }}>
          No hay clientes marcados como Fiador o Ambos. Cree uno en Clientes con el tipo «Fiador» o «Ambos».
        </HelperText>
      ) : (
        <>
          <TextInput
            mode="outlined"
            label="Buscar fiador (nombre, cédula o celular)"
            value={query}
            onChangeText={setQuery}
            autoCapitalize="none"
            disabled={disabled}
            left={<TextInput.Icon icon="magnify" />}
            style={{ backgroundColor: COLORS.card }}
            outlineStyle={{ borderRadius: RADIUS.md }}
          />
          {results.map((c) => (
            <TouchableRipple
              key={String(c.id)}
              onPress={() => {
                onAdd?.(c);
                setQuery("");
              }}
              style={styles.result}
              disabled={disabled}
            >
              <View>
                <Text style={styles.resultName}>{c.customer_name}</Text>
                <Text style={styles.resultDetail}>{detail(c)}</Text>
              </View>
            </TouchableRipple>
          ))}
          {query.trim() !== "" && results.length === 0 && (
            <HelperText type="info" visible style={{ paddingHorizontal: 0 }}>
              Ningún fiador coincide con la búsqueda.
            </HelperText>
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: SPACING.xs, marginBottom: SPACING.sm },
  chip: { backgroundColor: COLORS.primarySoft },
  result: {
    paddingVertical: SPACING.sm,
    paddingHorizontal: SPACING.sm,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  resultName: { fontSize: 14, fontWeight: "600", color: COLORS.text },
  resultDetail: { fontSize: 12, color: COLORS.muted },
});
