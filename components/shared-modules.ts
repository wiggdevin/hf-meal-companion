"use client";
// Modules that most signed-in screens use. The bundler copies a module into each screen's chunks unless the
// layout already has it, so these load once, with the layout (scripts/perf-budget.json holds the total).
import "@/components/ui/CardFrame";
import "@/components/ui/PageTitle";
import "@/components/ui/Field";
import "@/components/ui/Surface";
import "@/components/ui/EmptyState";
import "@/components/ui/ListRow";
import "@/components/ui/ConfirmSheet";
import "@/components/ui/Button";
import "@/components/Segmented";
import "@/components/HeaderAvatar";
import "@/components/today/island/SproutFigure";
import "@/components/social/tribe-preference";
import "@/lib/shopping-client";
import "@/lib/estimator-client";
import "@/lib/body-profile-client";
import "@/lib/foods/starter-client";
import "@/lib/rule-review-client";
import "@/lib/constraints-client";
import "@/components/custom-rule-text";
import "@/lib/training/active-program";
import "@/lib/training/tab-lock";
import "@/lib/sync/idb";
import "@/lib/errors/user-message";
