#!/usr/bin/env bash
set -euo pipefail

# Restore point created before Track 1 edits (stability & cleanup)
RESTORE_BRANCH="restore-2027-01-02-426edb2"
RESTORE_COMMIT="426edb2ad26c11aa671436fa628d42902d1b1166"
MODE="${1:-files}"

if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "خطأ: يجب تشغيل السكربت من داخل مجلد مستودع AssociaTech-dz." >&2
  exit 1
fi

REF=""
if git rev-parse --verify --quiet "$RESTORE_BRANCH" >/dev/null; then
  REF="$RESTORE_BRANCH"
elif git rev-parse --verify --quiet "$RESTORE_COMMIT" >/dev/null; then
  REF="$RESTORE_COMMIT"
else
  echo "خطأ: نقطة الاستعادة ($RESTORE_BRANCH / $RESTORE_COMMIT) غير موجودة." >&2
  exit 1
fi

case "$MODE" in
  --check)
    echo "الفروقات مقارنة بنقطة الاستعادة ($REF):"
    git diff --stat "$REF"
    echo ""
    echo "الحالة الحالية:"
    git status --short
    ;;
  --hard)
    echo "تحذير: سيؤدي هذا إلى إعادة الفرع الحالي بالكامل إلى $RESTORE_COMMIT وحذف التغييرات غير المحفوظة."
    read -r -p "اكتب RESTORE للتأكيد: " confirm
    if [[ "$confirm" != "RESTORE" ]]; then
      echo "تم إلغاء الاستعادة."
      exit 0
    fi
    git reset --hard "$REF"
    echo "تمت الاستعادة الكاملة إلى $RESTORE_COMMIT بنجاح."
    ;;
  files|--files)
    echo "سيتم استعادة ملفات المشروع (بما فيها الصور المحذوفة) من نقطة الاستعادة: $REF"
    git diff --stat "$REF" || true
    read -r -p "هل تريد المتابعة؟ [y/N]: " ans
    if [[ "${ans,,}" != "y" && "${ans,,}" != "yes" ]]; then
      echo "تم إلغاء الاستعادة."
      exit 0
    fi
    git checkout "$REF" -- .
    echo "تمت استعادة الملفات المتتبعة من $REF بنجاح."
    echo "ملاحظة: للتحقق من النتيجة نفّذ: git status && for t in tests/*.cjs; do node \"\$t\" || exit 1; done"
    ;;
  *)
    echo "الاستخدام:"
    echo "  ./restore-track1.sh --check   # معاينة الفروقات فقط دون تعديل"
    echo "  ./restore-track1.sh           # استعادة جميع الملفات المتتبعة من نقطة الاستعادة"
    echo "  ./restore-track1.sh --hard    # إعادة ضبط كاملة للفرع الحالي إلى الالتزام الأصلي"
    exit 1
    ;;
esac
