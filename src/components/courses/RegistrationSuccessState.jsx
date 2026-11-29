import { useSiteConfig } from '../../context/SiteConfigContext';

export function RegistrationSuccessState({ lastRegistered, selectedCourse, onReset }) {
  const { getWhatsAppLink } = useSiteConfig();

  const waMsg = `Hola, acabo de enviar mis datos de interés a nombre de ${lastRegistered?.fullName || ''} para recibir información del curso ${selectedCourse?.title || ''}.`;
  const waLink = getWhatsAppLink(waMsg);

  return (
    <div className="text-center space-y-4 py-3">
      <i className="ri-checkbox-circle-fill text-6xl text-emerald-500"></i>
      <h4 className="font-black text-lg text-gray-900 dark:text-white">¡Datos Enviados Correctamente!</h4>
      <p className="text-xs sm:text-sm text-gray-600 dark:text-gray-300 leading-relaxed">
        Hola <strong>{lastRegistered?.fullName}</strong>, tus datos de interés para el curso de <strong>{selectedCourse.title}</strong> fueron enviados correctamente. Nuestro personal podrá ponerse en contacto contigo para brindarte información.
      </p>

      {waLink && (
        <a
          href={waLink}
          target="_blank"
          rel="noopener noreferrer"
          className="w-full py-3.5 rounded-xl bg-[#25D366] hover:bg-[#1EBE57] text-white font-extrabold text-sm shadow-md transition-all flex items-center justify-center gap-2 mt-2"
        >
          <i className="ri-whatsapp-line text-xl"></i>
          <span>Contactar por WhatsApp</span>
        </a>
      )}

      <button
        onClick={onReset}
        className="text-xs text-gray-400 hover:underline block mx-auto pt-2 cursor-pointer"
      >
        Registrar a otra persona
      </button>
    </div>
  );
}
