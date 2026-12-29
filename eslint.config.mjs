import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

const eslintConfig = [
    ...nextCoreWebVitals,
    ...nextTypescript,
    {
        // .claude/ — рабочие деревья агентов со своими .next и node_modules,
        // .remember/ — локальные заметки инструментов; ни то ни другое не код
        // проекта, а без исключения хук pre-commit линтит их сборки.
        // coverage/ — отчёт покрытия: генерируется прогоном test:coverage,
        // с его появлением линт начинал ругаться на него самого.
        ignores: ["src/generated/**/*", ".claude/**", ".remember/**", "coverage/**"]
    }
];

export default eslintConfig;