import React from "react";
import { View } from "react-native";
import { HelperText, SegmentedButtons, TextInput } from "react-native-paper";
import { COLORS } from "../theme/colors";
import { RADIUS, SPACING } from "../theme/layout";
import { money, formatAmountInput } from "../utils/format";
import { localSymbol } from "../utils/countryProfile";
import { CHARGE_MODES, amountFromPercent, percentFromAmount, sanitizePercent } from "../utils/chargeMode";

// Campo de comisión / cargos administrativos / deducción: monto (C$) o % del monto del crédito.
// El padre guarda `amount` (en moneda: lo que se usa en la cuota y se manda al servidor), `mode` y `percent`.
// Cambiar de modo conserva el valor: de monto a % calcula el % equivalente, y de % a monto deja el monto resultante.
export default function ChargeField({ label, icon, mode, onModeChange, amount, onAmountChange, percent, onPercentChange, loanAmount, style }) {
  const isPercent = mode === CHARGE_MODES.PERCENT;

  const changeMode = (next) => {
    if (!next || next === mode) return;
    if (next === CHARGE_MODES.PERCENT) onPercentChange(percentFromAmount(loanAmount, amount));
    else onAmountChange(percent ? formatAmountInput(amountFromPercent(loanAmount, percent).toFixed(2)) : "");
    onModeChange(next);
  };

  return (
    <View style={style}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACING.xs }}>
        <TextInput
          mode="outlined"
          label={isPercent ? `${label} (% del monto)` : label}
          value={isPercent ? percent : amount}
          onChangeText={(t) => (isPercent ? onPercentChange(sanitizePercent(t)) : onAmountChange(t))}
          keyboardType="decimal-pad"
          style={{ backgroundColor: COLORS.card, flex: 1 }}
          outlineStyle={{ borderRadius: RADIUS.md }}
          left={<TextInput.Icon icon={icon} />}
          right={isPercent ? <TextInput.Affix text="%" /> : undefined}
        />
        <SegmentedButtons
          density="small"
          value={mode}
          onValueChange={changeMode}
          buttons={[
            { value: CHARGE_MODES.AMOUNT, label: localSymbol(), accessibilityLabel: "Monto fijo" },
            { value: CHARGE_MODES.PERCENT, label: "%", accessibilityLabel: "Porcentaje del monto" },
          ]}
          style={{ width: 112 }}
        />
      </View>
      {isPercent && (
        <HelperText type="info" style={{ paddingHorizontal: 0 }}>
          Equivale a {money(amountFromPercent(loanAmount, percent))}
        </HelperText>
      )}
    </View>
  );
}
