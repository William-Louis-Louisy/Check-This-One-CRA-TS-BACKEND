import sgMail from "../middlewares/NodeMailerConfig";

interface IContactForm {
  email: string;
  subject: string;
  message: string;
}

export const sendContactEmail = async (formData: IContactForm) => {
  try {
    const from = process.env.EMAIL_USER;
    const to = process.env.MAIL_TRANSPORT === "resend" ? process.env.CONTACT_EMAIL_TO?.trim() : from;
    if (!from || !to) throw new Error("Missing mail configuration");
    const msg = {
      to,
      from,
      replyTo: formData.email,
      subject: formData.subject,
      text: formData.message,
    };

    await sgMail.send(msg);
  } catch (error) {
    throw error;
  }
};
