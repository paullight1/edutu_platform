type ProfileSection = "Personal" | "Education" | "Preferences";

const steps: Array<{ key: string; section: ProfileSection; prompt: string }> = [
  { key: "country", section: "Personal", prompt: "Add your country of residence to check location requirements." },
  { key: "courseOfStudy", section: "Education", prompt: "Add your field of study to find subject-specific opportunities." },
  { key: "interests", section: "Preferences", prompt: "Choose interests to help rank opportunities in your field." },
  { key: "skills", section: "Preferences", prompt: "Add skills to find opportunities that use them." },
  { key: "interestedCountries", section: "Preferences", prompt: "Choose where you want to study or work." },
  { key: "dateOfBirth", section: "Personal", prompt: "Add your birth date to check age requirements." },
  { key: "school", section: "Education", prompt: "Add your school or university." },
  { key: "cgpa", section: "Education", prompt: "Add your GPA to check academic requirements." },
  { key: "fullName", section: "Personal", prompt: "Add your name to your profile." },
];

export function nextMatchingDetail(missing: Array<{ key: string }>) {
  return steps.find(step => missing.some(field => field.key === step.key)) ??
    { key: "review", section: "Personal", prompt: "Review your matching details." };
}
